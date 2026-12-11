import { ArtifactType } from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { GitHubPRState, Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS } from "./constants";
import {
  coverageGapRepositoryScopeSql,
  sessionLinkEvidenceSql,
} from "./session-linked-targets";

export async function selectUnlinkedOpenPullRequestTargets(input: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  now: Date;
  limit: number;
}): Promise<{ pullRequestDetailId: string; number: number }[]> {
  const repositoryFullName = normalizeRepoFullName(input.repositoryFullName);
  const staleBefore = new Date(
    input.now.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS
  );
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string; number: number }[]>(Prisma.sql`
      SELECT prd.id, prd.number
      FROM pull_request_detail prd
      INNER JOIN artifacts branch
        ON branch.id = prd.branch_artifact_id
        AND branch.organization_id = ${input.organizationId}::uuid
        AND branch.type = ${ArtifactType.Branch}::"ArtifactType"
      WHERE prd.organization_id = ${input.organizationId}::uuid
        AND ${coverageGapRepositoryScopeSql(input.repositoryId, repositoryFullName)}
        AND prd.pr_state = ${GitHubPRState.OPEN}::"GitHubPRState"
        AND (
          prd.last_refresh_attempt_at IS NULL
          OR prd.last_refresh_attempt_at < ${staleBefore}
        )
        AND (${sessionLinkEvidenceSql(input.organizationId, repositoryFullName)}) IS NOT TRUE
      ORDER BY prd.last_refresh_attempt_at ASC NULLS FIRST, prd.id ASC
      LIMIT ${input.limit}
    `)
  );
  if (rows.length > 0) {
    log.info("[reconcile-pull-requests] unlinked open pull requests selected", {
      organizationId: input.organizationId,
      repositoryFullName: input.repositoryFullName,
      pullRequestNumbers: rows.map((row) => row.number),
    });
  }
  return rows.map((row) => ({
    pullRequestDetailId: row.id,
    number: row.number,
  }));
}
