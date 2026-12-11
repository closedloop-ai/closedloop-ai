import { randomUUID } from "node:crypto";
import {
  GitHubBackfillStatus,
  type GitHubBackfillSummary,
} from "@repo/api/src/types/github";
import type {
  GitHubBundledPullRequestsObservation,
  GitHubBundledPullRequestsResult,
  GitHubFetchCredentialType,
} from "@repo/api/src/types/github-read-model";
import {
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  GitHubProviderBudgetState,
} from "@repo/api/src/types/github-read-model";
import {
  type RepositoryDefaultProvenance,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import { withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  queryBundledPullRequestsWithProviderResult,
  queryStatusCheckRollupWithProviderResult,
} from "@repo/github";
import {
  listAllPullRequestIssueComments,
  listAllPullRequestReviewComments,
  listAllPullRequestReviews,
} from "@repo/github/pull-request-comment-lists";
import type { Octokit } from "@repo/github/user-token-auth";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import pLimit from "p-limit";
import { z } from "zod";
import { writeReconciledPullRequestFailures } from "@/app/cron/reconcile-pull-requests/reconcile-projection-write";
import {
  createGitHubReadCostObserver,
  GitHubReadCostRoute,
} from "@/lib/github/github-read-cost-log";
import {
  recordSyncClientNoAccessIfRepoDenied,
  recordSyncClientRateLimits,
  recordSyncClientRepoReached,
} from "@/lib/github/github-sync-client-feedback";
import { getGitHubSyncClient } from "@/lib/github/github-sync-client-pool";
import {
  backfillFetchProvenance,
  fetchCredentialTypeFromKind,
} from "@/lib/github-fetch-provenance";
import {
  claimOrganizationRun,
  isOrganizationRunInFlight,
  type OrganizationRunGateDefinition,
  releaseOrganizationRun,
} from "@/lib/organization-run-gate";
import { writeOrganizationSettingsKey } from "@/lib/organization-settings-write";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  type BackfillRepositoryListCounts,
  type GitHubBackfillCandidate,
  getBackfillCandidates,
  readBackfillRepositoryListCounts,
} from "./backfill-candidates";
import {
  type BackfillCommentLists,
  reconcileProjectedComments,
} from "./backfill-comment-reconcile";
import type {
  GitHubBackfillProjectionDiff,
  GitHubBackfillPullRequestMetadata,
} from "./backfill-projection-contract";
import {
  addProjectionDiff,
  emptyProjectionDiff,
} from "./backfill-projection-diff-counter";
import { githubBackfillProjectionWriter } from "./backfill-projection-writer";
import { getBackfillTargetPullRequestNumbers } from "./backfill-target-pull-requests";

export type RunGitHubBackfillInput = {
  organizationId: string;

  approvedForVisibleWrites?: boolean;
  repositoryLimit?: number;

  bypassCooldown?: boolean;
};

const BACKFILL_LOG_PREFIX = "[github/backfill]";
const DEFAULT_REPOSITORY_LIMIT = 10;

export const PULL_REQUEST_BACKFILL_MAX_PAGES = 20;
export const PULL_REQUEST_BACKFILL_MAX_ITEMS = 500;

const PULL_REQUEST_METADATA_LIMIT = 25;

export const PULL_REQUEST_METADATA_CONCURRENCY = 5;

export const PULL_REQUEST_METADATA_READS_PER_PULL_REQUEST = 4;
export const BACKFILL_SETTINGS_KEY = "githubBackfillLatestSummary";
export const BACKFILL_RUN_GATE_SETTINGS_KEY = "githubBackfillRunGate";
const BACKFILL_RUN_LEASE_MS = 20 * 60 * 1000;
const BACKFILL_RUN_COOLDOWN_MS = 30 * 1000;

const BACKFILL_SETTINGS_WRITE_SUBJECT = "GitHub backfill settings write";
const BACKFILL_RUN_GATE: OrganizationRunGateDefinition = {
  settingsKey: BACKFILL_RUN_GATE_SETTINGS_KEY,
  lockName: "github-backfill-run",
  leaseMs: BACKFILL_RUN_LEASE_MS,
  cooldownMs: BACKFILL_RUN_COOLDOWN_MS,
  writeSubject: BACKFILL_SETTINGS_WRITE_SUBJECT,
};
const gitHubBackfillSummarySchema = z.object({
  status: z.enum(GitHubBackfillStatus),
  repositoryCount: z.number().int().min(0),
  branchCount: z.number().int().min(0),
  pullRequestCount: z.number().int().min(0),
  branchProjectionChangeCount: z.number().int().min(0),
  pullRequestProjectionChangeCount: z.number().int().min(0),
  lifecycleAtomProjectionChangeCount: z.number().int().min(0).default(0),
  branchLastActivityProjectionChangeCount: z.number().int().min(0).default(0),
  reviewDecisionProjectionChangeCount: z.number().int().min(0),
  checkProjectionChangeCount: z.number().int().min(0),
  issueCommentProjectionChangeCount: z.number().int().min(0).default(0),
  reviewCommentProjectionChangeCount: z.number().int().min(0).default(0),
  reviewThreadProjectionChangeCount: z.number().int().min(0).default(0),
  reviewProjectionChangeCount: z.number().int().min(0).default(0),
  statusCheckProjectionChangeCount: z.number().int().min(0).default(0),
  skippedBranchCount: z.number().int().min(0),
  dryRun: z.boolean(),
  ownerApprovalRequired: z.boolean(),
  failures: z.array(z.string()),
});
const settingsObjectSchema = z.record(z.string(), z.unknown());

export type GitHubBackfillStart =
  | { claimed: true; completion: Promise<GitHubBackfillSummary> }
  | { claimed: false; summary: GitHubBackfillSummary };

export const githubBackfillService = {
  async runPostConnectBackfill(
    input: RunGitHubBackfillInput
  ): Promise<GitHubBackfillSummary> {
    const start = await startPostConnectBackfill(input);
    return start.claimed ? await start.completion : start.summary;
  },
  startPostConnectBackfill(
    input: RunGitHubBackfillInput,

    recordClaim?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<GitHubBackfillStart> {
    return startPostConnectBackfill(input, recordClaim);
  },
  getLatestBackfillSummary(
    organizationId: string
  ): Promise<GitHubBackfillSummary> {
    return getLatestBackfillSummary(organizationId);
  },
};

async function startPostConnectBackfill(
  input: RunGitHubBackfillInput,
  recordClaim?: RecordWriteInTransaction<OrganizationWriteOutcome>
): Promise<GitHubBackfillStart> {
  const claim = await claimOrganizationRun(
    input.organizationId,
    BACKFILL_RUN_GATE,
    { bypassCooldown: Boolean(input.bypassCooldown), recordClaim }
  );
  if (!claim.claimed) {
    return {
      claimed: false,
      summary: latestSummaryFromSettings(claim.settings),
    };
  }

  const completion = runPostConnectBackfillAfterClaim(input).finally(() =>
    releaseOrganizationRun(input.organizationId, BACKFILL_RUN_GATE)
  );
  return { claimed: true, completion };
}

async function runPostConnectBackfillAfterClaim(
  input: RunGitHubBackfillInput
): Promise<GitHubBackfillSummary> {
  const repositoryLimit = clampRepositoryLimit(input.repositoryLimit);
  const failures: string[] = [];
  let branchCount = 0;
  let pullRequestCount = 0;
  let projectionDiff = emptyProjectionDiff();
  const candidates = await getBackfillCandidates(input.organizationId);
  const scopedRepositories = candidates.slice(0, repositoryLimit);

  for (const repository of scopedRepositories) {
    const outcome = await sweepBackfillRepository(repository, input);
    branchCount += outcome.branchCount;
    pullRequestCount += outcome.pullRequestCount;
    failures.push(...outcome.failures);
    if (outcome.diff) {
      projectionDiff = addProjectionDiff(projectionDiff, outcome.diff);
    }
  }

  const summary = {
    status: resolveBackfillStatus(
      failures,
      Boolean(input.approvedForVisibleWrites)
    ),
    repositoryCount: scopedRepositories.length,
    branchCount,
    pullRequestCount,
    ...projectionDiff,
    dryRun: !input.approvedForVisibleWrites,
    ownerApprovalRequired: !input.approvedForVisibleWrites,
    failures,
  };
  await persistLatestBackfillSummary(input.organizationId, summary);
  return summary;
}

type BackfillRepositoryOutcome = {
  branchCount: number;
  pullRequestCount: number;

  diff: GitHubBackfillProjectionDiff | null;
  failures: string[];
};

async function sweepBackfillRepository(
  repository: GitHubBackfillCandidate,
  input: RunGitHubBackfillInput
): Promise<BackfillRepositoryOutcome> {
  const feedbackContext = {
    logPrefix: BACKFILL_LOG_PREFIX,
    organizationId: input.organizationId,
    repositoryFullName: repository.fullName,
  };
  try {
    const targetNumbers = await getBackfillTargetPullRequestNumbers(
      input.organizationId,
      repository.repositoryId,
      repository.fullName
    );

    const drawn = await getGitHubSyncClient({
      organizationId: input.organizationId,
      target: { owner: repository.owner, repo: repository.name },
    });
    if (!drawn.ok) {
      return repositoryOutcome({
        failures: [`${repository.fullName}:${drawn.error.reason}`],
      });
    }
    const client = drawn.value;
    const credentialType = fetchCredentialTypeFromKind(client.kind);
    const authorityProvenance = backfillAuthorityProvenance(
      credentialType,
      client.credentialOwnerId
    );
    const costObserver = createGitHubReadCostObserver({
      route: GitHubReadCostRoute.Backfill,
      organizationId: input.organizationId,
      repositoryId: repository.repositoryId,
      repositoryFullName: repository.fullName,
    });

    const observations: GitHubBundledPullRequestsObservation[] = [];
    const [listCounts, bundledPullRequests] = await Promise.all([
      readBackfillRepositoryListCountsBestEffort({
        candidate: repository,
        organizationId: input.organizationId,
      }),
      queryBundledPullRequestsWithProviderResult(
        client.octokit,
        repository.owner,
        repository.name,
        targetNumbers,
        bundledReadOptions(targetNumbers),
        (observation) => {
          observations.push(observation);
          costObserver(observation);
        },
        repositoryDefaultObservationContext(authorityProvenance)
      ),
    ]);
    const counts = {
      branchCount: listCounts.branchCount,
      pullRequestCount: listCounts.pullRequestCount,
    };

    observations.push(...listCounts.observations);
    await recordSyncClientRateLimits(client, observations, feedbackContext);
    if (bundledPullRequests.status !== GitHubProviderResultStatus.Success) {
      if (input.approvedForVisibleWrites) {
        await writeReconciledPullRequestFailures({
          organizationId: input.organizationId,
          repositoryId: repository.repositoryId,
          repositoryFullName: repository.fullName,
          pullRequestNumbers: targetNumbers,
          result: bundledPullRequests,
          provenance: authorityProvenance,
        });
      }
      await recordSyncClientNoAccessIfRepoDenied(
        client,
        bundledPullRequests.status,
        feedbackContext
      );
      return repositoryOutcome({
        ...counts,
        failures: [`${repository.fullName}:${bundledPullRequests.status}`],
      });
    }
    await recordSyncClientRepoReached(client, feedbackContext);
    const metadata = await fetchPullRequestMetadata(
      client.octokit,
      repository,
      bundledPullRequests.value.pullRequests
    );
    const projectionInput = {
      organizationId: input.organizationId,
      repository: {
        id: repository.repositoryId,
        fullName: repository.fullName,
      },
      pullRequests: bundledPullRequests.value.pullRequests,
      pullRequestMetadata: metadata.pullRequestMetadata,
    };
    const projected: { number: number; pullRequestDetailId: string }[] = [];
    const diff = input.approvedForVisibleWrites
      ? await githubBackfillProjectionWriter.write({
          ...projectionInput,
          credential: {
            type: credentialType,
            ownerId: client.credentialOwnerId,
          },
          onPullRequestProjected: (pullRequest) => projected.push(pullRequest),
        })
      : await githubBackfillProjectionWriter.diff(projectionInput);
    const commentFailures = await reconcileProjectedComments(
      repository.fullName,
      projected,
      metadata.commentListsByNumber,
      backfillFetchProvenance({
        credentialType,
        credentialOwnerId: client.credentialOwnerId,
      })
    );
    const budgetFailures =
      bundledPullRequests.value.rateLimit.state ===
      GitHubProviderBudgetState.Low
        ? [`${repository.fullName}:provider_budget_low`]
        : [];
    return repositoryOutcome({
      ...counts,
      diff,
      failures: [
        ...listCounts.failures,
        ...metadata.failures,
        ...commentFailures,
        ...coverageShortfallFailures(repository.fullName, bundledPullRequests),
        ...budgetFailures,
      ],
    });
  } catch {
    return repositoryOutcome({ failures: [repository.fullName] });
  }
}

async function readBackfillRepositoryListCountsBestEffort(
  input: Parameters<typeof readBackfillRepositoryListCounts>[0]
): Promise<BackfillRepositoryListCounts & { failures: string[] }> {
  try {
    const counts = await readBackfillRepositoryListCounts(input);
    return { ...counts, failures: [] };
  } catch (error) {
    log.warn(`${BACKFILL_LOG_PREFIX} repository list counts failed`, {
      organizationId: input.organizationId,
      repositoryFullName: input.candidate.fullName,
      error: parseError(error),
    });
    return {
      branchCount: 0,
      pullRequestCount: 0,
      observations: [],
      failures: [`${input.candidate.fullName}:list_counts_unavailable`],
    };
  }
}

function coverageShortfallFailures(
  repositoryFullName: string,
  bundled: { value: GitHubBundledPullRequestsResult }
): string[] {
  const failures: string[] = [];
  if (bundled.value.truncated) {
    failures.push(`${repositoryFullName}:target_search_truncated`);
  }
  const missing = bundled.value.missingTargetNumbers?.length ?? 0;
  if (missing > 0) {
    failures.push(`${repositoryFullName}:targets_missing:${missing}`);
  }
  return failures;
}

function repositoryOutcome(
  overrides: Partial<BackfillRepositoryOutcome>
): BackfillRepositoryOutcome {
  return {
    branchCount: overrides.branchCount ?? 0,
    pullRequestCount: overrides.pullRequestCount ?? 0,
    diff: overrides.diff ?? null,
    failures: overrides.failures ?? [],
  };
}

function backfillAuthorityProvenance(
  credentialType: GitHubFetchCredentialType,
  credentialOwnerId: string | null
): RepositoryDefaultProvenance {
  return {
    source: RepositoryDefaultSource.PullRequestGraphql,
    mechanism: GitHubFetchMechanism.Graphql,
    trigger: GitHubFetchTrigger.Backfill,
    credentialType,
    ...(credentialOwnerId ? { credentialOwnerId } : {}),
    observationKey: randomUUID(),
    observedAt: new Date().toISOString(),
  };
}

function bundledReadOptions(targetNumbers: number[]) {
  const targeted = targetNumbers.length > 0;
  return {
    maxItems: targeted ? PULL_REQUEST_BACKFILL_MAX_ITEMS : undefined,
    maxPages: targeted ? PULL_REQUEST_BACKFILL_MAX_PAGES : undefined,
    targetNumbers,
  };
}

function repositoryDefaultObservationContext(
  provenance: RepositoryDefaultProvenance
) {
  return {
    mechanism: provenance.mechanism,
    trigger: provenance.trigger,
    credentialType: provenance.credentialType,
    ...(provenance.credentialOwnerId
      ? { credentialOwnerId: provenance.credentialOwnerId }
      : {}),
    observationKey: provenance.observationKey,
    observedAt: provenance.observedAt,
  };
}

async function fetchPullRequestMetadata(
  octokit: Octokit,
  repository: {
    fullName: string;
    owner: string;
    name: string;
  },
  pullRequests: readonly { number: number; headSha: string | null }[]
): Promise<{
  pullRequestMetadata: GitHubBackfillPullRequestMetadata[];
  commentListsByNumber: Map<number, BackfillCommentLists>;
  failures: string[];
}> {
  const targets = pullRequests.slice(0, PULL_REQUEST_METADATA_LIMIT);
  const limit = pLimit(PULL_REQUEST_METADATA_CONCURRENCY);

  const settled = await Promise.allSettled(
    targets.map((pullRequest) =>
      limit(() =>
        fetchSinglePullRequestMetadata(octokit, repository, pullRequest)
      )
    )
  );

  const pullRequestMetadata: GitHubBackfillPullRequestMetadata[] = [];
  const commentListsByNumber = new Map<number, BackfillCommentLists>();
  const failures: string[] = [];
  for (const [index, result] of settled.entries()) {
    if (result.status === "fulfilled") {
      pullRequestMetadata.push(result.value.metadata);
      commentListsByNumber.set(
        result.value.metadata.number,
        result.value.commentLists
      );
      failures.push(...result.value.failures);
      continue;
    }

    failures.push(
      `${repository.fullName}#${targets[index]?.number}:metadata:rejected`
    );
  }
  return { pullRequestMetadata, commentListsByNumber, failures };
}

async function fetchSinglePullRequestMetadata(
  octokit: Octokit,
  repository: {
    fullName: string;
    owner: string;
    name: string;
  },
  pullRequest: { number: number; headSha: string | null }
): Promise<{
  metadata: GitHubBackfillPullRequestMetadata;
  commentLists: BackfillCommentLists;
  failures: string[];
}> {
  const listedAt = new Date();
  const [issueComments, reviewComments, reviews, statusCheckRollup] =
    await Promise.all([
      listAllPullRequestIssueComments(
        octokit,
        repository.owner,
        repository.name,
        pullRequest.number
      ),
      listAllPullRequestReviewComments(
        octokit,
        repository.owner,
        repository.name,
        pullRequest.number
      ),
      listAllPullRequestReviews(
        octokit,
        repository.owner,
        repository.name,
        pullRequest.number
      ),
      pullRequest.headSha
        ? queryStatusCheckRollupWithProviderResult(
            octokit,
            repository.owner,
            repository.name,
            pullRequest.headSha
          )
        : Promise.resolve(null),
    ]);
  return {
    metadata: {
      number: pullRequest.number,
      issueComments:
        issueComments.status === GitHubProviderResultStatus.Success
          ? issueComments.value.items
          : [],
      issueCommentsComplete:
        issueComments.status === GitHubProviderResultStatus.Success &&
        issueComments.value.complete,
      reviewComments:
        reviewComments.status === GitHubProviderResultStatus.Success
          ? reviewComments.value.items
          : [],
      reviewCommentsComplete:
        reviewComments.status === GitHubProviderResultStatus.Success &&
        reviewComments.value.complete,
      reviews:
        reviews.status === GitHubProviderResultStatus.Success
          ? reviews.value.items
          : [],
      statusCheckRollup:
        statusCheckRollup?.status === GitHubProviderResultStatus.Success
          ? statusCheckRollup.value
          : null,
    },
    commentLists: { issueComments, reviewComments, reviews, listedAt },
    failures: collectMetadataFailures(repository.fullName, pullRequest.number, {
      issueComments: issueComments.status,
      reviewComments: reviewComments.status,
      reviews: reviews.status,
      statusCheckRollup: statusCheckRollup?.status ?? "skipped",
    }),
  };
}

function collectMetadataFailures(
  repositoryFullName: string,
  pullRequestNumber: number,
  statuses: {
    issueComments: GitHubProviderResultStatus;
    reviewComments: GitHubProviderResultStatus;
    reviews: GitHubProviderResultStatus;
    statusCheckRollup: GitHubProviderResultStatus | "skipped";
  }
): string[] {
  const failures: string[] = [];
  for (const [kind, status] of Object.entries(statuses)) {
    if (status === GitHubProviderResultStatus.Success || status === "skipped") {
      continue;
    }
    failures.push(
      `${repositoryFullName}#${pullRequestNumber}:${kind}:${status}`
    );
  }
  return failures;
}

function resolveBackfillStatus(
  failures: string[],
  approvedForVisibleWrites: boolean
): GitHubBackfillStatus {
  if (failures.length > 0) {
    return GitHubBackfillStatus.Degraded;
  }
  if (approvedForVisibleWrites) {
    return GitHubBackfillStatus.Completed;
  }
  return GitHubBackfillStatus.OwnerApprovalRequired;
}

function clampRepositoryLimit(value: number | undefined): number {
  if (!Number.isSafeInteger(value) || value == null) {
    return DEFAULT_REPOSITORY_LIMIT;
  }
  return Math.min(Math.max(1, value), DEFAULT_REPOSITORY_LIMIT);
}

async function getLatestBackfillSummary(
  organizationId: string
): Promise<GitHubBackfillSummary> {
  const organization = await withDb((db) =>
    db.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    })
  );
  const settings = settingsObjectSchema.parse(organization?.settings ?? {});
  const summary = latestSummaryFromSettings(settings);
  if (!isOrganizationRunInFlight(settings, BACKFILL_RUN_GATE)) {
    return summary;
  }

  return { ...summary, status: GitHubBackfillStatus.Running };
}

async function persistLatestBackfillSummary(
  organizationId: string,
  summary: GitHubBackfillSummary
): Promise<void> {
  await writeOrganizationSettingsKey(
    organizationId,
    BACKFILL_SETTINGS_KEY,
    summary,
    BACKFILL_SETTINGS_WRITE_SUBJECT
  );
}

function latestSummaryFromSettings(
  settings: Record<string, unknown>
): GitHubBackfillSummary {
  const parsed = gitHubBackfillSummarySchema.safeParse(
    settings[BACKFILL_SETTINGS_KEY]
  );
  return parsed.success ? parsed.data : emptyBackfillSummary();
}

function emptyBackfillSummary(): GitHubBackfillSummary {
  return {
    status: GitHubBackfillStatus.NotStarted,
    repositoryCount: 0,
    branchCount: 0,
    pullRequestCount: 0,
    branchProjectionChangeCount: 0,
    pullRequestProjectionChangeCount: 0,
    lifecycleAtomProjectionChangeCount: 0,
    branchLastActivityProjectionChangeCount: 0,
    reviewDecisionProjectionChangeCount: 0,
    checkProjectionChangeCount: 0,
    issueCommentProjectionChangeCount: 0,
    reviewCommentProjectionChangeCount: 0,
    reviewThreadProjectionChangeCount: 0,
    reviewProjectionChangeCount: 0,
    statusCheckProjectionChangeCount: 0,
    skippedBranchCount: 0,
    dryRun: true,
    ownerApprovalRequired: true,
    failures: [],
  };
}
