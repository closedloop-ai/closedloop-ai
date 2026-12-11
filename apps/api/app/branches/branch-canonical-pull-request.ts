import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { hasObservedPullRequestEvidence } from "@repo/api/src/types/pull-request-lifecycle-observation";
import type { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { isEmptyPullRequestStub } from "./pull-request-current-promotion";
import { isProviderAuthoritativePullRequest } from "./pull-request-provider-authority";

export const BranchCanonicalPullRequestSource = {
  Pointer: "pointer",
  OwnedSet: "owned_set",
  None: "none",
} as const;
export type BranchCanonicalPullRequestSource =
  (typeof BranchCanonicalPullRequestSource)[keyof typeof BranchCanonicalPullRequestSource];

export type BranchCanonicalPullRequestDetail = {
  id: string;
  fetchMechanism: string | null;
  githubId: string | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  prState: string | null;
  isDraft: boolean | null;
  title: string | null;
  reviewDecision: string | null;
  githubCreatedAt: Date | string | null;
  closedAt: Date | string | null;
  mergedAt: Date | string | null;
};

export type BranchCanonicalPullRequestResolution = {
  id: string | null;

  pointerId: string | null;
  source: BranchCanonicalPullRequestSource;

  pointerDivergedFromOwnedSet: boolean;

  ambiguous: boolean;
};

export function resolveBranchCanonicalPullRequestId(row: {
  currentPullRequestDetailId: string | null;
  pullRequestDetails: readonly BranchCanonicalPullRequestDetail[];
  ownedSetSelectedId: string | null;
}): BranchCanonicalPullRequestResolution {
  const pointed = row.currentPullRequestDetailId
    ? (row.pullRequestDetails.find(
        (detail) => detail.id === row.currentPullRequestDetailId
      ) ?? null)
    : null;
  const pointerIsValid = pointed !== null && !isEmptyPullRequestStub(pointed);
  if (!pointerIsValid) {
    return {
      id: row.ownedSetSelectedId,
      pointerId: null,
      source:
        row.ownedSetSelectedId === null
          ? BranchCanonicalPullRequestSource.None
          : BranchCanonicalPullRequestSource.OwnedSet,
      pointerDivergedFromOwnedSet: false,
      ambiguous: false,
    };
  }
  const diverged =
    row.ownedSetSelectedId !== null && row.ownedSetSelectedId !== pointed.id;
  const contender = diverged
    ? (row.pullRequestDetails.find(
        (detail) => detail.id === row.ownedSetSelectedId
      ) ?? null)
    : null;
  const winner = contender
    ? arbitrateBranchCanonicalCandidates(pointed, contender)
    : pointed;
  return {
    id: (winner ?? pointed).id,
    pointerId: pointed.id,
    source:
      winner === contender && contender !== null
        ? BranchCanonicalPullRequestSource.OwnedSet
        : BranchCanonicalPullRequestSource.Pointer,
    pointerDivergedFromOwnedSet: diverged,
    ambiguous: winner === null,
  };
}

function arbitrateBranchCanonicalCandidates(
  pointed: BranchCanonicalPullRequestDetail,
  contender: BranchCanonicalPullRequestDetail
): BranchCanonicalPullRequestDetail | null {
  const pointedSuitability = branchCanonicalSuitability(pointed);
  const contenderSuitability = branchCanonicalSuitability(contender);
  if (pointedSuitability !== contenderSuitability) {
    return pointedSuitability > contenderSuitability ? pointed : contender;
  }
  const pointedIsAuthoritative = isProviderAuthoritativePullRequest(pointed);
  const contenderIsAuthoritative =
    isProviderAuthoritativePullRequest(contender);
  if (pointedIsAuthoritative === contenderIsAuthoritative) {
    return null;
  }
  return contenderIsAuthoritative ? contender : pointed;
}

function branchCanonicalSuitability(
  detail: BranchCanonicalPullRequestDetail
): number {
  if (!hasObservedPullRequestEvidence(detail)) {
    return BranchCanonicalSuitability.Factless;
  }
  return isTerminalPullRequestDetail(detail)
    ? BranchCanonicalSuitability.Terminal
    : BranchCanonicalSuitability.Live;
}

function isTerminalPullRequestDetail(
  detail: BranchCanonicalPullRequestDetail
): boolean {
  return (
    detail.mergedAt != null ||
    detail.closedAt != null ||
    detail.prState === GitHubPRState.Merged ||
    detail.prState === GitHubPRState.Closed
  );
}

export function reportBranchCanonicalPointerDivergence(input: {
  organizationId: string;
  branchArtifactId: string;
  pointerId: string;
  ownedSetSelectedId: string;
}): void {
  if (
    !admitCanonicalDivergenceEmission(
      BranchCanonicalDivergenceEvent.PointerDivergence,
      input
    )
  ) {
    return;
  }
  log.warn("branch canonical pointer diverged from owned-set selection", {
    event: BranchCanonicalDivergenceEvent.PointerDivergence,
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
    pointerId: input.pointerId,
    ownedSetSelectedId: input.ownedSetSelectedId,
  });
}

/**
 * "This branch has a PR at all" — the coverage donut's numerator (ISS-8153).
 * Keyed on OWNED ROWS, never the pointer: the schema does not constrain
 * `currentPullRequestDetailId` to the owning branch, and an absent pointer
 * (the pre-promotion tier-2 shape) must not read as "no PR" when PR rows
 * exist.
 */
export function branchHasAnyPullRequestWhere(): Prisma.BranchDetailWhereInput {
  return { artifact: { is: { pullRequestDetails: { some: {} } } } };
}

export function branchHasNoPullRequestWhere(): Prisma.BranchDetailWhereInput {
  return { artifact: { is: { pullRequestDetails: { none: {} } } } };
}

export function reportBranchCanonicalPullRequestAmbiguity(input: {
  organizationId: string;
  branchArtifactId: string;
  pointerId: string;
  ownedSetSelectedId: string;
}): void {
  if (
    !admitCanonicalDivergenceEmission(
      BranchCanonicalDivergenceEvent.PullRequestAmbiguity,
      input
    )
  ) {
    return;
  }
  log.warn("branch canonical pull request selection is ambiguous", {
    event: BranchCanonicalDivergenceEvent.PullRequestAmbiguity,
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
    pointerId: input.pointerId,
    ownedSetSelectedId: input.ownedSetSelectedId,
  });
}

const BranchCanonicalSuitability = {
  Factless: 0,
  Terminal: 1,
  Live: 2,
} as const;

export function branchOwnsPullRequestDetail(
  branch: RepositoryIdentityRow,
  detail: RepositoryIdentityRow
): boolean {
  const branchProviderId = branch.repository?.githubRepoId ?? null;
  const detailProviderId = detail.repository?.githubRepoId ?? null;
  if (branchProviderId && detailProviderId) {
    return branchProviderId === detailProviderId;
  }
  const branchFullName = repositoryIdentityFullName(branch);
  const detailFullName = repositoryIdentityFullName(detail);
  return Boolean(
    branchFullName && detailFullName && branchFullName === detailFullName
  );
}

type RepositoryIdentityRow = {
  repositoryFullName?: string | null;
  repository?: { fullName: string; githubRepoId?: string | null } | null;
};

export type TombstonedRepositoryIdentity = {
  fullName: string;
  githubRepoId?: string | null;
};

function repositoryIdentityFullName(row: RepositoryIdentityRow): string | null {
  const fullName = row.repository?.fullName ?? row.repositoryFullName;
  return fullName ? normalizeRepoFullName(fullName) : null;
}

export function tombstonedRepositoryWhere(
  repository: TombstonedRepositoryIdentity
): Prisma.GitHubInstallationRepositoryWhereInput {
  if (repository.githubRepoId) {
    return {
      ...TOMBSTONED_REPOSITORY_WHERE,
      githubRepoId: repository.githubRepoId,
    };
  }
  return {
    ...TOMBSTONED_REPOSITORY_WHERE,
    fullName: {
      equals: normalizeRepoFullName(repository.fullName),
      mode: "insensitive",
    },
  };
}

export const TOMBSTONED_REPOSITORY_WHERE = {
  removedAt: { not: null },
} as const satisfies Prisma.GitHubInstallationRepositoryWhereInput;

export function branchCandidatePullRequests<
  Pointer extends object,
  Owned extends object,
>(
  branch: { currentPullRequestDetail: Pointer | null } | null | undefined,
  ownedPullRequestDetails: readonly Owned[] | null | undefined
): readonly (Pointer | Owned)[] {
  const pointer = branch?.currentPullRequestDetail;
  return [...(pointer ? [pointer] : []), ...(ownedPullRequestDetails ?? [])];
}

export const BranchCanonicalDivergenceEvent = {
  PointerDivergence: "branch_canonical_pointer_divergence",
  PullRequestAmbiguity: "branch_canonical_pull_request_ambiguity",
} as const;
export type BranchCanonicalDivergenceEvent =
  (typeof BranchCanonicalDivergenceEvent)[keyof typeof BranchCanonicalDivergenceEvent];

const CANONICAL_DIVERGENCE_SUPPRESSED_EVENT: Record<
  BranchCanonicalDivergenceEvent,
  string
> = {
  [BranchCanonicalDivergenceEvent.PointerDivergence]:
    "branch_canonical_pointer_divergence_suppressed",
  [BranchCanonicalDivergenceEvent.PullRequestAmbiguity]:
    "branch_canonical_pull_request_ambiguity_suppressed",
};

const CANONICAL_DIVERGENCE_ORG_SUPPRESSED_EVENT: Record<
  BranchCanonicalDivergenceEvent,
  string
> = {
  [BranchCanonicalDivergenceEvent.PointerDivergence]:
    "branch_canonical_pointer_divergence_org_budget_suppressed",
  [BranchCanonicalDivergenceEvent.PullRequestAmbiguity]:
    "branch_canonical_pull_request_ambiguity_org_budget_suppressed",
};

type CanonicalDivergenceEmissionContext = {
  event: BranchCanonicalDivergenceEvent;
  organizationId: string;
  branchArtifactId: string;
};

type CanonicalDivergenceOrgEmissionContext = {
  event: BranchCanonicalDivergenceEvent;
  organizationId: string;
};

const MAX_CANONICAL_DIVERGENCE_DETAILS_PER_ORG_WINDOW = 20;

const canonicalDivergenceThrottle =
  new FixedWindowEmissionThrottle<CanonicalDivergenceEmissionContext>({
    onFlush: (context, suppressedCount, cause) =>
      logCanonicalDivergenceSuppressed(context, suppressedCount, cause),
  });

const canonicalDivergenceOrgThrottle =
  new FixedWindowEmissionThrottle<CanonicalDivergenceOrgEmissionContext>({
    maxPerWindow: MAX_CANONICAL_DIVERGENCE_DETAILS_PER_ORG_WINDOW,
    onFlush: (context, suppressedCount, cause) =>
      logCanonicalDivergenceOrgSuppressed(context, suppressedCount, cause),
  });

export function drainBranchCanonicalDivergenceEmissions(now: number): number {
  return (
    canonicalDivergenceThrottle.drainExpired(now) +
    canonicalDivergenceOrgThrottle.drainExpired(now)
  );
}

export function resetBranchCanonicalDivergenceThrottle(): void {
  canonicalDivergenceThrottle.clear();
  canonicalDivergenceOrgThrottle.clear();
}

function admitCanonicalDivergenceEmission(
  event: BranchCanonicalDivergenceEvent,
  input: { organizationId: string; branchArtifactId: string }
): boolean {
  const context: CanonicalDivergenceEmissionContext = {
    event,
    organizationId: input.organizationId,
    branchArtifactId: input.branchArtifactId,
  };

  const key = `${event}\u0000${input.organizationId}\u0000${input.branchArtifactId}`;

  const now = Date.now();
  const decision = canonicalDivergenceThrottle.record(key, context, now);
  if (decision.flushedSuppressedCount > 0) {
    logCanonicalDivergenceSuppressed(
      context,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  if (!decision.emit) {
    return false;
  }
  return admitCanonicalDivergenceOrgBudget(event, input.organizationId, now);
}

function admitCanonicalDivergenceOrgBudget(
  event: BranchCanonicalDivergenceEvent,
  organizationId: string,
  now: number
): boolean {
  const context: CanonicalDivergenceOrgEmissionContext = {
    event,
    organizationId,
  };
  const decision = canonicalDivergenceOrgThrottle.record(
    orgDivergenceKey(event, organizationId),
    context,
    now
  );
  if (decision.flushedSuppressedCount > 0) {
    logCanonicalDivergenceOrgSuppressed(
      context,
      decision.flushedSuppressedCount,
      EmissionRollupCause.Window
    );
  }
  return decision.emit;
}

function logCanonicalDivergenceOrgSuppressed(
  context: CanonicalDivergenceOrgEmissionContext,
  suppressed: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(CANONICAL_DIVERGENCE_ORG_SUPPRESSED_EVENT[context.event], {
    event: CANONICAL_DIVERGENCE_ORG_SUPPRESSED_EVENT[context.event],
    organizationId: context.organizationId,
    suppressed,
    flushedBy,
  });
}

function logCanonicalDivergenceSuppressed(
  context: CanonicalDivergenceEmissionContext,
  suppressed: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(CANONICAL_DIVERGENCE_SUPPRESSED_EVENT[context.event], {
    event: CANONICAL_DIVERGENCE_SUPPRESSED_EVENT[context.event],
    organizationId: context.organizationId,
    branchArtifactId: context.branchArtifactId,
    suppressed,
    flushedBy,
  });
}

function orgDivergenceKey(
  event: BranchCanonicalDivergenceEvent,
  organizationId: string
): string {
  return `${event}\u0000${organizationId}`;
}

/**
 * {@link branchOwnsPullRequestDetail} as a Prisma predicate, for a read that
 * narrows the candidate list in the query (ISS-8903, restored by ISS-10173).
 *
 * `PullRequestDetail.repositoryId` is nullable enrichment (PRD-510 D2), so an
 * App-backed branch can own a desktop-written row no installation has adopted
 * yet; matching the surrogate id alone would discard exactly that row. A
 * repo-less branch compares on the normalized full name.
 *
 * It is still narrower than the twin in one case: the twin compares provider
 * ids (`githubRepoId`), this compares surrogate ids, so a row carrying an
 * older installation's surrogate for the same provider repository is not
 * matched.
 *
 * `organizationId` is a second, independent axis the twin does not need: the
 * twin classifies rows an org-scoped read already fetched, while this predicate
 * is the fetch, reaching `PullRequestDetail` through a relation keyed on
 * `branchArtifactId` alone.
 */
export function branchOwnedPullRequestWhere(branch: {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
}): Prisma.PullRequestDetailWhereInput {
  const normalizedFullName = normalizeRepoFullName(branch.repositoryFullName);
  if (branch.repositoryId) {
    return {
      organizationId: branch.organizationId,
      OR: [
        { repositoryId: branch.repositoryId },
        { repositoryId: null, repositoryFullName: normalizedFullName },
      ],
    };
  }
  return {
    organizationId: branch.organizationId,
    repositoryFullName: normalizedFullName,
  };
}
