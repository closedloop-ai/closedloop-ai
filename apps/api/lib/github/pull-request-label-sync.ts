import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  mapTagsToPullRequestLabels,
  type PullRequestLabelMapping,
} from "@repo/api/src/types/pull-request-label";
import {
  emptyPullRequestLabelSyncResult,
  type PullRequestLabelSyncResult,
  PullRequestLabelSyncStatus,
} from "@repo/api/src/types/pull-request-label-sync-status";
import { withDb } from "@repo/database";
import { getInstallationOctokit } from "@repo/github/installation-auth";
import { reconcilePullRequestLabels } from "@repo/github/pull-request-labels";
import { log } from "@repo/observability/log";

export const PULL_REQUEST_LABEL_SOURCE_SUBTYPES = [
  ArtifactSubtype.Prd,
  ArtifactSubtype.ImplementationPlan,
  ArtifactSubtype.Feature,
] as const;

type ArtifactPullRequestLabelSyncInput = {
  organizationId: string;
  projectId: string;
  artifactId: string;
  installationId: string;
  owner: string;
  repo: string;
  pullNumber: number;
};

export async function resolveArtifactTagLabels(input: {
  organizationId: string;
  projectId: string;
  artifactId: string;
}): Promise<PullRequestLabelMapping | null> {
  const source = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        id: input.artifactId,
        organizationId: input.organizationId,
        projectId: input.projectId,
        type: ArtifactType.Document,
        subtype: { in: [...PULL_REQUEST_LABEL_SOURCE_SUBTYPES] },
      },
      select: { id: true },
    })
  );
  if (!source) {
    return null;
  }

  const rows = await withDb((db) =>
    db.tagArtifact.findMany({
      where: {
        artifactId: input.artifactId,
        tag: { organizationId: input.organizationId },
      },
      select: { tag: { select: { name: true, color: true } } },
      orderBy: { tag: { name: "asc" } },
    })
  );
  return mapTagsToPullRequestLabels(rows.map((row) => row.tag));
}

export async function syncPullRequestLabelsFromArtifactTags(
  input: ArtifactPullRequestLabelSyncInput
): Promise<PullRequestLabelSyncResult> {
  try {
    const mapping = await resolveArtifactTagLabels({
      organizationId: input.organizationId,
      projectId: input.projectId,
      artifactId: input.artifactId,
    });
    if (mapping === null) {
      log.warn("[pullRequestLabelSync] Rejected tag source for PR labels", {
        artifactId: input.artifactId,
        projectId: input.projectId,
        owner: input.owner,
        repo: input.repo,
        pullNumber: input.pullNumber,
      });
      return emptyPullRequestLabelSyncResult(
        PullRequestLabelSyncStatus.SourceRejected
      );
    }

    if (mapping.droppedTagNames.length > 0) {
      log.warn(
        "[pullRequestLabelSync] Tag count exceeds the PR label ceiling",
        {
          artifactId: input.artifactId,
          owner: input.owner,
          repo: input.repo,
          pullNumber: input.pullNumber,
          appliedLabelCount: mapping.labels.length,
          droppedLabels: mapping.droppedTagNames,
        }
      );
    }

    if (mapping.labels.length === 0) {
      return {
        ...emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.NoOp),
        droppedLabels: mapping.droppedTagNames,
      };
    }

    const octokit = await getInstallationOctokit(input.installationId);
    const result = await reconcilePullRequestLabels(
      octokit,
      {
        owner: input.owner,
        repo: input.repo,
        pullNumber: input.pullNumber,
      },
      mapping.labels
    );

    if (result.status === PullRequestLabelSyncStatus.Applied) {
      log.info("[pullRequestLabelSync] Applied artifact tags as PR labels", {
        artifactId: input.artifactId,
        owner: input.owner,
        repo: input.repo,
        pullNumber: input.pullNumber,
        createdLabelCount: result.createdLabels.length,
        addedLabelCount: result.addedLabels.length,
      });
    }
    return { ...result, droppedLabels: mapping.droppedTagNames };
  } catch (error) {
    log.warn("[pullRequestLabelSync] Label propagation failed", {
      artifactId: input.artifactId,
      owner: input.owner,
      repo: input.repo,
      pullNumber: input.pullNumber,
      error: error instanceof Error ? error.message : String(error),
    });
    return emptyPullRequestLabelSyncResult(PullRequestLabelSyncStatus.Failed);
  }
}
