import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { unverifiedOpenPullRequestWhere } from "@/lib/pull-request-invariant-audit-population";
import {
  RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS,
  RECONCILE_UNVERIFIED_PULL_REQUEST_BATCH,
} from "./constants";

export async function selectUnverifiedPullRequestTargets(input: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  now: Date;
}): Promise<number[]> {
  const staleBefore = new Date(
    input.now.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS
  );
  const repoScope = input.repositoryId
    ? { repositoryId: input.repositoryId }
    : {
        repositoryId: null,
        repositoryFullName: normalizeRepoFullName(input.repositoryFullName),
      };
  const rows = await withDb((db) =>
    db.pullRequestDetail.findMany({
      where: {
        organizationId: input.organizationId,
        ...repoScope,
        AND: [
          unverifiedOpenPullRequestWhere(),
          {
            OR: [
              { lastRefreshAttemptAt: null },
              { lastRefreshAttemptAt: { lt: staleBefore } },
            ],
          },
        ],
      },
      select: { number: true },
      orderBy: [
        { lastRefreshAttemptAt: { sort: "asc", nulls: "first" } },
        { id: "asc" },
      ],
      take: RECONCILE_UNVERIFIED_PULL_REQUEST_BATCH,
    })
  );
  const pullRequestNumbers = rows.map((row) => row.number);
  if (pullRequestNumbers.length > 0) {
    log.info("[reconcile-pull-requests] unverified pull requests selected", {
      organizationId: input.organizationId,
      repositoryFullName: input.repositoryFullName,
      pullRequestNumbers,
    });
  }
  return pullRequestNumbers;
}
