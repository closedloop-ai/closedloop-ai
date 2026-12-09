import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import type { SessionMeshPublishInput } from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";

const PULL_REQUEST_PATTERN = /^#(\d{1,7})$/;
const GITHUB_REPOSITORY_PREFIX = "github.com/";

export async function resolvePullRequestHeadBranch(input: {
  organizationId: string;
  repository: string;
  lineage: SessionMeshPublishInput["lineage"];
}): Promise<string | undefined> {
  const digits = PULL_REQUEST_PATTERN.exec(
    input.lineage.pullRequest ?? ""
  )?.[1];
  const repository = input.repository.toLowerCase();
  if (!(digits && repository.startsWith(GITHUB_REPOSITORY_PREFIX))) {
    return undefined;
  }
  const repositoryFullName = normalizeRepoFullName(
    repository.slice(GITHUB_REPOSITORY_PREFIX.length)
  );
  try {
    const record = await withDb((db) =>
      db.pullRequestDetail.findFirst({
        where: {
          organizationId: input.organizationId,
          repositoryFullName,
          number: Number(digits),
          headRefName: { not: null },
        },
        select: { headRefName: true, headRepositoryFullName: true },
        orderBy: [
          { githubUpdatedAt: { sort: "desc", nulls: "last" } },
          { id: "asc" },
        ],
      })
    );
    if (
      record?.headRepositoryFullName &&
      normalizeRepoFullName(record.headRepositoryFullName) !==
        repositoryFullName
    ) {
      return undefined;
    }
    return record?.headRefName ?? undefined;
  } catch (error) {
    log.warn("session mesh pull request head branch lookup failed", {
      organizationId: input.organizationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}
