import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  branchProjection,
  pullRequestProjection,
  searchIndexService,
} from "@/app/search/search-index-service";

type IndexableBranchArtifact = {
  id: string;
  organizationId: string;
  priority: string | null;
  updatedAt: Date;
  branch: {
    branchName: string;
    baseBranch: string | null;
    repositoryFullName: string;
  } | null;
  pullRequest: {
    id: string;
    title: string | null;
    body: string | null;
  } | null;
};

export function indexBranchArtifactAfterCommit(
  artifact: IndexableBranchArtifact
): void {
  try {
    if (artifact.branch) {
      searchIndexService.indexAfterCommit(
        branchProjection({
          artifactId: artifact.id,
          organizationId: artifact.organizationId,
          title: artifact.branch.branchName,
          body: branchSearchBody(
            artifact.branch.repositoryFullName,
            artifact.branch.baseBranch
          ),
          priority: artifact.priority,
          updatedAt: artifact.updatedAt,
        })
      );
    }
    if (artifact.pullRequest) {
      searchIndexService.indexAfterCommit(
        pullRequestProjection({
          id: artifact.pullRequest.id,
          organizationId: artifact.organizationId,
          title: artifact.pullRequest.title,
          body: artifact.pullRequest.body,
          branchArtifactId: artifact.id,
          updatedAt: artifact.updatedAt,
        })
      );
    }
  } catch (error) {
    log.error("branch_search_index_after_commit_failed", {
      organizationId: artifact.organizationId,
      artifactId: artifact.id,
      error: parseError(error),
    });
  }
}

function branchSearchBody(
  repositoryFullName: string | null | undefined,
  baseBranch: string | null | undefined
): string | null {
  const parts = [repositoryFullName, baseBranch].filter(
    (p): p is string => typeof p === "string" && p.length > 0
  );
  return parts.length > 0 ? parts.join(" ") : null;
}
