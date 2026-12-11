import {
  emptyPullRequestLabelSyncResult,
  type PullRequestLabelSyncResult,
  PullRequestLabelSyncStatus,
} from "@repo/api/src/types/pull-request-label-sync-status";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  PULL_REQUEST_LABEL_SOURCE_SELECT,
  resolvePullRequestLabelSource,
} from "@/lib/github/pull-request-label-source";
import { syncPullRequestLabelsFromArtifactTags } from "@/lib/github/pull-request-label-sync";
import { activeInstallationRepositoryWhere } from "./installation-repository-scope";

export async function reconcilePullRequestLabelsForWebhook(input: {
  githubRepoId: string;
  repositoryFullName: string;
  installationId: string;
  pullNumber: number;
}): Promise<PullRequestLabelSyncResult> {
  try {
    const context = await loadPullRequestLabelContext(input);
    if (!context) {
      return emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.NoOp);
    }

    return await syncPullRequestLabelsFromArtifactTags({
      organizationId: context.organizationId,
      projectId: context.projectId,
      artifactId: context.documentArtifactId,
      installationId: input.installationId,
      owner: context.owner,
      repo: context.repo,
      pullNumber: input.pullNumber,
    });
  } catch (error) {
    log.warn("[reconcilePullRequestLabels] Label reconciliation failed", {
      repositoryFullName: input.repositoryFullName,
      pullNumber: input.pullNumber,
      error: error instanceof Error ? error.message : String(error),
    });
    return emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.Failed);
  }
}

type PullRequestLabelContext = {
  organizationId: string;
  projectId: string;
  owner: string;
  repo: string;
  documentArtifactId: string;
};

async function loadPullRequestLabelContext(input: {
  githubRepoId: string;
  repositoryFullName: string;
  installationId: string;
  pullNumber: number;
}): Promise<PullRequestLabelContext | null> {
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: activeInstallationRepositoryWhere({
        githubRepoId: input.githubRepoId,
        fullName: input.repositoryFullName,
        installationId: input.installationId,
      }),
      select: {
        id: true,
        owner: true,
        name: true,
        installation: { select: { organizationId: true } },
      },
    })
  );
  const organizationId = repository?.installation.organizationId;
  if (!(repository && organizationId)) {
    return null;
  }

  const detail = await withDb((db) =>
    db.pullRequestDetail.findUnique({
      where: {
        repositoryId_number: {
          repositoryId: repository.id,
          number: input.pullNumber,
        },
      },
      select: {
        artifact: { select: PULL_REQUEST_LABEL_SOURCE_SELECT },
        branchArtifact: { select: PULL_REQUEST_LABEL_SOURCE_SELECT },
      },
    })
  );
  const source = detail ? resolvePullRequestLabelSource(detail) : null;
  if (!source) {
    log.debug("[reconcilePullRequestLabels] No linked document, skipping", {
      repositoryFullName: input.repositoryFullName,
      pullNumber: input.pullNumber,
    });
    return null;
  }

  return {
    organizationId,
    projectId: source.projectId,
    owner: repository.owner,
    repo: repository.name,
    documentArtifactId: source.artifactId,
  };
}
