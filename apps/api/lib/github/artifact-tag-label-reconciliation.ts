import { LinkType } from "@repo/api/src/types/artifact";
import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { createDbFanoutLimiter, mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  PULL_REQUEST_LABEL_SOURCE_SELECT,
  type PullRequestLabelSourceRow,
  resolvePullRequestLabelSource,
} from "@/lib/github/pull-request-label-source";
import { syncPullRequestLabelsFromArtifactTags } from "@/lib/github/pull-request-label-sync";

const MAX_RECONCILED_PULL_REQUESTS = 100;

const PULL_REQUEST_PAGE_SIZE = 25;

export const ArtifactLabelReconciliationStatus = {
  Complete: "complete",
  Partial: "partial",
  Failed: "failed",
} as const;
export type ArtifactLabelReconciliationStatus =
  (typeof ArtifactLabelReconciliationStatus)[keyof typeof ArtifactLabelReconciliationStatus];

export type ArtifactLabelReconciliationOutcome = {
  status: ArtifactLabelReconciliationStatus;
  reconciledCount: number;
  failedCount: number;
  truncated: boolean;
};

export async function reconcileLinkedPullRequestLabelsForArtifact(input: {
  organizationId: string;
  artifactId: string;
}): Promise<ArtifactLabelReconciliationOutcome> {
  return await reconcileLinkedPullRequestLabelsForArtifacts({
    organizationId: input.organizationId,
    artifactIds: [input.artifactId],
  });
}

export async function reconcileLinkedPullRequestLabelsForArtifacts(input: {
  organizationId: string;
  artifactIds: readonly string[];
}): Promise<ArtifactLabelReconciliationOutcome> {
  const unique = [...new Set(input.artifactIds)];
  if (unique.length === 0) {
    return emptyOutcome();
  }

  const limiter = createDbFanoutLimiter();
  try {
    const loaded = await mapWithDbConcurrency(
      unique,
      (artifactId) =>
        loadLinkedPullRequestTargets({
          organizationId: input.organizationId,
          artifactId,
        }),
      limiter
    );

    const { targets, truncated } = collectTargets(loaded);
    if (targets.length === 0) {
      return {
        ...emptyOutcome(),
        truncated,
        status: outcomeStatus(truncated, 0),
      };
    }

    const failedCount = await syncTargets({
      organizationId: input.organizationId,
      targets,
      limiter,
    });

    if (truncated) {
      log.warn("[artifactTagLabels] Reconciliation stopped at the ceiling", {
        organizationId: input.organizationId,
        artifactIds: unique,
        reconciledCount: targets.length,
        ceiling: MAX_RECONCILED_PULL_REQUESTS,
      });
    }
    return {
      status: outcomeStatus(truncated, failedCount),
      reconciledCount: targets.length - failedCount,
      failedCount,
      truncated,
    };
  } catch (error) {
    log.warn("[artifactTagLabels] Reconciliation after tag change failed", {
      artifactIds: unique,
      error,
    });
    return {
      ...emptyOutcome(),
      status: ArtifactLabelReconciliationStatus.Failed,
    };
  }
}

type LinkedPullRequestTarget = {
  pullRequestDetailId: string;
  projectId: string;
  labelSourceArtifactId: string;
  installationId: string;
  owner: string;
  repo: string;
  pullNumber: number;
};

type LoadedTargets = {
  targets: LinkedPullRequestTarget[];
  truncated: boolean;
};

async function syncTargets(input: {
  organizationId: string;
  targets: readonly LinkedPullRequestTarget[];
  limiter: ReturnType<typeof createDbFanoutLimiter>;
}): Promise<number> {
  let failedCount = 0;
  await mapWithDbConcurrency(
    input.targets,
    async (target) => {
      try {
        await syncPullRequestLabelsFromArtifactTags({
          organizationId: input.organizationId,
          projectId: target.projectId,
          artifactId: target.labelSourceArtifactId,
          installationId: target.installationId,
          owner: target.owner,
          repo: target.repo,
          pullNumber: target.pullNumber,
        });
      } catch (error) {
        failedCount++;
        log.warn("[artifactTagLabels] Pull request did not reconcile", {
          pullRequestDetailId: target.pullRequestDetailId,
          artifactId: target.labelSourceArtifactId,
          error,
        });
      }
    },
    input.limiter
  );
  return failedCount;
}

function collectTargets(loaded: readonly LoadedTargets[]): LoadedTargets {
  const seen = new Set<string>();
  const targets: LinkedPullRequestTarget[] = [];
  let truncated = loaded.some((entry) => entry.truncated);
  for (const entry of loaded) {
    for (const target of entry.targets) {
      if (seen.has(target.pullRequestDetailId)) {
        continue;
      }
      seen.add(target.pullRequestDetailId);
      if (targets.length >= MAX_RECONCILED_PULL_REQUESTS) {
        truncated = true;
        continue;
      }
      targets.push(target);
    }
  }
  return { targets, truncated };
}

async function loadLinkedPullRequestTargets(input: {
  organizationId: string;
  artifactId: string;
}): Promise<LoadedTargets> {
  const targets: LinkedPullRequestTarget[] = [];
  let cursor: string | null = null;

  while (targets.length < MAX_RECONCILED_PULL_REQUESTS) {
    const rows = await readPullRequestPage({ ...input, cursor });
    for (const row of rows) {
      const target = toTarget(row);
      if (target) {
        targets.push(target);
      }
    }
    if (rows.length < PULL_REQUEST_PAGE_SIZE) {
      return { targets, truncated: false };
    }
    cursor = rows.at(-1)?.id ?? null;
    if (!cursor) {
      return { targets, truncated: false };
    }
  }
  return { targets, truncated: true };
}

type PullRequestDetailRow = {
  id: string;
  number: number;
  artifact: PullRequestLabelSourceRow | null;
  branchArtifact: PullRequestLabelSourceRow | null;
  repository: {
    owner: string;
    name: string;
    installation: { installationId: string };
  } | null;
};

async function readPullRequestPage(input: {
  organizationId: string;
  artifactId: string;
  cursor: string | null;
}): Promise<PullRequestDetailRow[]> {
  const linkedSide = {
    organizationId: input.organizationId,
    targetLinks: { some: producesLinkFilter(input.artifactId) },
  };
  return await withDb((db) =>
    db.pullRequestDetail.findMany({
      where: {
        organizationId: input.organizationId,
        OR: [{ branchArtifact: linkedSide }, { artifact: linkedSide }],
        repository: {
          removedAt: null,
          installation: {
            organizationId: input.organizationId,
            status: GitHubInstallationStatus.Active,
          },
        },
      },
      select: {
        id: true,
        number: true,
        artifact: { select: PULL_REQUEST_LABEL_SOURCE_SELECT },
        branchArtifact: { select: PULL_REQUEST_LABEL_SOURCE_SELECT },
        repository: {
          select: {
            owner: true,
            name: true,
            installation: { select: { installationId: true } },
          },
        },
      },
      orderBy: { id: "asc" },
      take: PULL_REQUEST_PAGE_SIZE,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    })
  );
}

function producesLinkFilter(artifactId: string) {
  return {
    linkType: LinkType.Produces,
    OR: [
      { sourceId: artifactId },
      {
        source: {
          targetLinks: {
            some: { linkType: LinkType.Produces, sourceId: artifactId },
          },
        },
      },
    ],
  };
}

function toTarget(row: PullRequestDetailRow): LinkedPullRequestTarget | null {
  const source = resolvePullRequestLabelSource(row);
  const installationId = row.repository?.installation.installationId;
  const owner = row.repository?.owner;
  const repo = row.repository?.name;
  if (!(source && installationId && owner && repo)) {
    return null;
  }
  return {
    pullRequestDetailId: row.id,
    projectId: source.projectId,
    labelSourceArtifactId: source.artifactId,
    installationId,
    owner,
    repo,
    pullNumber: row.number,
  };
}

function emptyOutcome(): ArtifactLabelReconciliationOutcome {
  return {
    status: ArtifactLabelReconciliationStatus.Complete,
    reconciledCount: 0,
    failedCount: 0,
    truncated: false,
  };
}

function outcomeStatus(
  truncated: boolean,
  failedCount: number
): ArtifactLabelReconciliationStatus {
  if (truncated || failedCount > 0) {
    return ArtifactLabelReconciliationStatus.Partial;
  }
  return ArtifactLabelReconciliationStatus.Complete;
}
