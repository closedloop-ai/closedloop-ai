import type { PushEvent } from "@octokit/webhooks-types";
import {
  ArtifactLinkOrigin,
  BranchBaseBranchSource,
  BranchHeadShaSource,
  BranchPushSource,
  LinkType,
} from "@repo/api/src/types/artifact";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import {
  type RepositoryDefaultAuthority,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import { Status } from "@repo/api/src/types/result";
import { MAX_SYNCED_COMMIT_MESSAGE_LENGTH } from "@repo/api/src/types/session-artifact-link";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import {
  ArtifactType,
  GitHubInstallationStatus,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { parseArtifactReferences } from "@repo/github/artifact-reference-parser";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { branchPushBackfillService } from "@/app/branches/branch-push-backfill-service";
import { invalidateBranchPushCoverageAfterWebhook } from "@/app/branches/branch-push-contribution-service";
import type { UpsertBranchArtifactInput } from "@/app/branches/branch-service";
import { upsertBranchArtifactWithAttribution } from "@/app/branches/branch-upsert-with-attribution";
import { resolveCloudBranchWriteEligibility } from "@/app/branches/branch-write-eligibility";
import { refreshBranchFileChangeCache } from "@/app/branches/file-cache-service";
import {
  commitService,
  type WebhookCommitInput,
} from "@/app/commits/commit-service";
import { bulkUpsertInstallationRepositories } from "@/app/integrations/github/service/repository-sync";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import { mapGitHubWebhookRepositoryDefaultAuthority } from "@/lib/github/repository-default-authority";
import {
  claimRepositoryDefaultObservationReceipt,
  RepositoryDefaultObservationTargetKind,
} from "@/lib/github/repository-default-observation-receipt";
import { githubAppWebhookFetchProvenance } from "@/lib/github-fetch-provenance";
import { pickPrimaryArtifactReference } from "./artifact-reference";
import { capturePushBranchActivity } from "./push-loc-evidence";

const HEAD_REF_PREFIX = "refs/heads/";

export async function handlePush(
  event: PushEvent,
  observation?: GitHubWebhookObservationContext
): Promise<Response> {
  const {
    ref,
    repository,
    before,
    after,
    commits,
    installation,
    created,
    deleted,
  } = event;

  const installationId = installation?.id;
  const branchName = parseBranchName(ref);

  log.debug("[handlePush] Processing push event", {
    repositoryFullName: repository.full_name,
    githubRepoId: repository.id,
    installationId,
    ref,
    commitsCount: commits.length,
    beforeSha: before,
    afterSha: after,
  });

  if (!installationId) {
    log.error("github_repository_default_authority_malformed", {
      outcome: "missing_installation_id",
      providerRepositoryId: String(repository.id),
      repositoryFullName: repository.full_name,
      source: RepositoryDefaultSource.PushWebhook,
    });
    return NextResponse.json({
      message: "Push event missing installation identity, ignoring",
      ok: true,
    });
  }

  if (!branchName) {
    log.debug("[handlePush] Skipping non-branch ref", { ref });
    return NextResponse.json({
      message: "Ignoring non-branch push ref",
      ok: true,
    });
  }

  const repositoryRow = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        githubRepoId: String(repository.id),
        fullName: repository.full_name,
        removedAt: null,
        installation: {
          installationId: String(installationId),
          status: GitHubInstallationStatus.ACTIVE,
          organizationId: { not: null },
        },
      },
      select: {
        id: true,
        installationId: true,
        fullName: true,
        installation: { select: { organizationId: true } },
      },
    })
  );

  if (!repositoryRow?.installation.organizationId) {
    log.debug("[handlePush] Repository not found in database, skipping", {
      githubRepoId: repository.id,
      repositoryFullName: repository.full_name,
    });
    return NextResponse.json({
      message: "Repository not tracked, ignoring push event",
      ok: true,
    });
  }
  const organizationId = repositoryRow.installation.organizationId;

  const lastPushedAt = repository.pushed_at
    ? new Date(
        typeof repository.pushed_at === "number"
          ? repository.pushed_at * 1000
          : repository.pushed_at
      )
    : new Date();

  const defaultAuthority = mapGitHubWebhookRepositoryDefaultAuthority(
    repository,
    RepositoryDefaultSource.PushWebhook,
    observation,
    lastPushedAt
  );
  const authorityEventIsCurrent = await withDb.tx(async (tx) => {
    if (
      observation &&
      !(await claimRepositoryDefaultObservationReceipt(tx, {
        organizationId,
        targetKind:
          RepositoryDefaultObservationTargetKind.GitHubInstallationRepository,
        targetId: repositoryRow.id,
        source: RepositoryDefaultSource.PushWebhook,
        observationKey: observation.deliveryId,
        observedAt: observation.observedAt,
      }))
    ) {
      return false;
    }
    const pushedAtUpdate = await tx.gitHubInstallationRepository.updateMany({
      where: {
        id: repositoryRow.id,
        OR: [{ lastPushedAt: null }, { lastPushedAt: { lt: lastPushedAt } }],
      },
      data: { lastPushedAt },
    });
    const authorityEventIsCurrent =
      pushedAtUpdate.count > 0 ||
      (await hasEqualStoredPushTime(tx, repositoryRow.id, lastPushedAt));
    if (defaultAuthority && authorityEventIsCurrent) {
      await bulkUpsertInstallationRepositories(
        tx,
        repositoryRow.installationId,
        [
          {
            githubRepoId: String(repository.id),
            fullName: repository.full_name,
            name: repository.name,
            owner: repository.owner.login,
            private: repository.private,
            defaultAuthority,
          },
        ]
      );
    }
    return authorityEventIsCurrent;
  });
  const eligibilityInput = buildPushEligibilityInput({
    organizationId,
    repositoryId: repositoryRow.id,
    repositoryFullName: repositoryRow.fullName,
    branchName,
    defaultAuthority,
    useFreshObservation: Boolean(authorityEventIsCurrent && observation),
  });
  const branchEligibility = await withDb((db) =>
    resolveCloudBranchWriteEligibility(db, eligibilityInput)
  );
  if (branchEligibility.kind === "not_materialized") {
    log.debug("[handlePush] Branch push excluded by default authority", {
      cause: branchEligibility.cause,
      reason: branchEligibility.reason,
      branchName,
      repositoryFullName: repository.full_name,
    });
    return NextResponse.json({
      message: "Default branch push ignored",
      ok: true,
    });
  }

  const source = await resolvePushSourceArtifact({
    organizationId: repositoryRow.installation.organizationId,
    repositoryFullName: repositoryRow.fullName,
    branchName,
  });
  if (source.kind === "skipped") {
    log.debug("[handlePush] Branch push skipped, no resolvable lineage", {
      branchName,
      repositoryFullName: repository.full_name,
      reason: source.reason,
    });
    return NextResponse.json({
      message: "No resolvable lineage for branch push",
      ok: true,
    });
  }

  const result = await upsertBranchArtifactWithAttribution({
    ...eligibilityInput,
    defaultBranch: repository.default_branch,
    projectId: source.projectId,
    projectFillOnly: true,
    sourceArtifactId: source.sourceArtifactId,
    sourceLinkOrigin:
      source.via === "branch_name_reference"
        ? ArtifactLinkOrigin.GithubBranchLineage
        : undefined,
    createdById: source.createdById,
    baseBranch: repository.default_branch,
    baseBranchSource: BranchBaseBranchSource.RepositoryDefault,
    headSha: deleted ? null : after,
    headShaSource: deleted ? null : BranchHeadShaSource.PushWebhook,
    headShaObservedAt: lastPushedAt,
    firstPushedAt: deleted ? null : lastPushedAt,
    pushSource: deleted ? null : BranchPushSource.Webhook,
    fetchProvenance: githubAppWebhookFetchProvenance(),
    beforeSha: before,
    isCreate: created,
    isDelete: deleted,
    deletedAt: deleted ? lastPushedAt : null,
  });

  if (!result.ok) {
    const message =
      result.error === Status.Conflict
        ? "Stale branch push ignored"
        : "Branch push rejected";
    log.debug("[handlePush] Branch materialization skipped", {
      branchName,
      repositoryFullName: repository.full_name,
      status: result.error,
    });
    return NextResponse.json({ message, ok: true });
  }
  await captureBranchPushCollaborator({
    event,
    organizationId,
    branchArtifactId: result.value.id,
    observation,
  });
  if (!deleted) {
    waitUntil(
      refreshBranchFileChangeCache(result.value.id, {
        organizationId: repositoryRow.installation.organizationId,
      })
        .then((refreshResult) => {
          if (!refreshResult.ok) {
            log.warn(
              "[handlePush] Branch file-cache refresh did not complete",
              {
                branchArtifactId: result.value.id,
                status: refreshResult.error,
              }
            );
          }
        })
        .catch((error) => {
          log.warn("[handlePush] Branch file-cache refresh failed", {
            branchArtifactId: result.value.id,
            organizationId: repositoryRow.installation.organizationId,
            error: error instanceof Error ? error.message : String(error),
          });
        })
    );
    waitUntil(
      capturePushBranchActivity({
        branchArtifactId: result.value.id,
        deliveryId: observation?.deliveryId,
        event,
        installationId: String(installationId),
        organizationId,
      })
    );
  }

  log.debug("[handlePush] Materialized branch artifact from push", {
    branchArtifactId: result.value.id,
    branchName,
    githubRepoId: repository.id,
  });

  await persistPushCommits({
    deleted,
    organizationId: repositoryRow.installation.organizationId,
    repositoryFullName: repositoryRow.fullName,
    branchArtifactId: result.value.id,
    commits,
  });

  return NextResponse.json({
    message: "Push event processed successfully",
    ok: true,
  });
}

async function hasEqualStoredPushTime(
  tx: TransactionClient,
  repositoryId: string,
  incomingPushedAt: Date
): Promise<boolean> {
  const current = await tx.gitHubInstallationRepository.findUnique({
    where: { id: repositoryId },
    select: { lastPushedAt: true },
  });
  return current?.lastPushedAt?.getTime() === incomingPushedAt.getTime();
}

function toWebhookCommitTimestamp(
  value: string | null | undefined
): Date | null {
  if (!value) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function mapPushCommits(commits: PushEvent["commits"]): WebhookCommitInput[] {
  return commits.map((commit) => ({
    sha: commit.id,
    message: commit.message.slice(0, MAX_SYNCED_COMMIT_MESSAGE_LENGTH),
    committedAt: toWebhookCommitTimestamp(commit.timestamp),
    authoredAt: toWebhookCommitTimestamp(commit.author.date),
    authorName: commit.author.name,
    authorEmail: commit.author.email,
    authorLogin: commit.author.username ?? null,
    filesChanged:
      commit.added.length + commit.modified.length + commit.removed.length,
  }));
}

async function persistPushCommits(input: {
  deleted: boolean;
  organizationId: string;
  repositoryFullName: string;
  branchArtifactId: string;
  commits: PushEvent["commits"];
}): Promise<void> {
  if (input.deleted || input.commits.length === 0) {
    return;
  }
  try {
    await commitService.recordWebhookCommits({
      organizationId: input.organizationId,
      repositoryFullName: input.repositoryFullName,
      branchArtifactId: input.branchArtifactId,
      commits: mapPushCommits(input.commits),
    });
  } catch (error) {
    log.warn("[handlePush] Commit persistence failed", {
      branchArtifactId: input.branchArtifactId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function parseBranchName(ref: string): string | null {
  return ref.startsWith(HEAD_REF_PREFIX)
    ? ref.slice(HEAD_REF_PREFIX.length)
    : null;
}

function buildPushEligibilityInput(input: {
  organizationId: string;
  repositoryId: string;
  repositoryFullName: string;
  branchName: string;
  defaultAuthority: RepositoryDefaultAuthority | undefined;
  useFreshObservation: boolean;
}): Pick<
  UpsertBranchArtifactInput,
  | "organizationId"
  | "repositoryId"
  | "repositoryFullName"
  | "branchName"
  | "repositoryDefaultObservation"
> {
  const base = {
    organizationId: input.organizationId,
    repositoryId: input.repositoryId,
    repositoryFullName: input.repositoryFullName,
    branchName: input.branchName,
  };
  if (!input.useFreshObservation) {
    return base;
  }
  return {
    ...base,
    repositoryDefaultObservation: input.defaultAuthority
      ? { authority: input.defaultAuthority }
      : undefined,
  };
}

type PushSourceResolution = {
  kind: "resolved";
  via: "branch_name_reference" | "existing_parent";
  sourceArtifactId: string | null;
  projectId: string | null;
  createdById: string | null;
};

type PushSourceSkip = {
  kind: "skipped";
  reason: PushSourceSkipReason;
};

async function resolvePushSourceArtifact({
  organizationId,
  repositoryFullName,
  branchName,
}: {
  organizationId: string;
  repositoryFullName: string;
  branchName: string;
}): Promise<PushSourceResolution | PushSourceSkip> {
  const primaryRef = pickPrimaryArtifactReference(
    parseArtifactReferences(branchName, "", process.env.NEXT_PUBLIC_APP_URL)
  );

  if (primaryRef) {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: {
          organizationId,
          slug: { in: expandSlugAliases(primaryRef.slug) },
          type: ArtifactType.DOCUMENT,
          subtype: primaryRef.docType,
        },
        select: { id: true, createdById: true, projectId: true },
      })
    );
    if (artifact) {
      return {
        kind: "resolved",
        via: "branch_name_reference",
        sourceArtifactId: artifact.id,
        projectId: artifact.projectId,
        createdById: artifact.createdById,
      };
    }
  }

  const existingBranch = await withDb((db) =>
    db.branchDetail.findUnique({
      where: {
        organizationId_repositoryFullName_branchName: {
          organizationId,
          repositoryFullName: normalizeRepoFullName(repositoryFullName),
          branchName,
        },
      },
      select: {
        artifact: {
          select: {
            projectId: true,
            targetLinks: {
              where: {
                linkType: LinkType.Produces,
                source: { type: ArtifactType.DOCUMENT },
              },
              select: { source: { select: { id: true, createdById: true } } },
              orderBy: { createdAt: "asc" },
              take: 1,
            },
          },
        },
      },
    })
  );
  if (!existingBranch) {
    return {
      kind: "skipped",
      reason: PushSourceSkipReason.UnresolvedBranchLineage,
    };
  }
  const linkedSource = existingBranch.artifact.targetLinks[0]?.source ?? null;
  return {
    kind: "resolved",
    via: "existing_parent",
    sourceArtifactId: linkedSource?.id ?? null,
    projectId: existingBranch.artifact.projectId,
    createdById: linkedSource?.createdById ?? null,
  };
}

export const PushSourceSkipReason = {
  UnresolvedBranchLineage: "unresolved_branch_lineage",
} as const;

export type PushSourceSkipReason =
  (typeof PushSourceSkipReason)[keyof typeof PushSourceSkipReason];

async function captureBranchPushCollaborator(input: {
  event: PushEvent;
  organizationId: string;
  branchArtifactId: string;
  observation?: GitHubWebhookObservationContext;
}): Promise<void> {
  if (input.event.deleted || input.event.commits.length === 0) {
    return;
  }
  await invalidateBranchPushCoverageAfterWebhook({
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
  });
  waitUntil(
    branchPushBackfillService
      .captureWebhookPush({
        organizationId: input.organizationId,
        branchArtifactId: input.branchArtifactId,
        beforeSha: input.event.before,
        afterSha: input.event.after,
        observedAt: input.observation?.observedAt ?? new Date(),
        sender: input.event.sender,
        deliveryId: input.observation?.deliveryId,
      })
      .catch((error) => {
        log.warn("[handlePush] Branch pusher lookup failed", {
          organizationId: input.organizationId,
          branchArtifactId: input.branchArtifactId,
          error: error instanceof Error ? error.message : String(error),
        });
      })
  );
}
