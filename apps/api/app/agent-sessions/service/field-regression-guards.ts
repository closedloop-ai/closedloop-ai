import type { Priority } from "@repo/api/src/types/common";
import {
  normalizeSessionStatus,
  type SessionStatus,
  TERMINAL_SESSION_STATUSES,
} from "@repo/api/src/types/session-status";
import { sessionWebSearchCostUsd } from "@repo/cost/session-web-search-cost";
import {
  isWithinTrustedFutureBoundary,
  MAX_TRUSTED_FUTURE_SKEW_MS,
} from "@/lib/trusted-timestamp";
import { maxDate } from "./coercion";
import type { SessionTotals } from "./records";

export type RegressionGuardedTimestamps = {
  sessionStartedAt: Date | null;
  sessionUpdatedAt: Date | null;
  sessionEndedAt: Date | null;
};

export function resolveGuardedTimestampPatch(
  existing: RegressionGuardedTimestamps,
  incoming: {
    sessionStartedAt: Date;
    sessionUpdatedAt: Date;
    sessionEndedAt: Date | null;
  },
  options?: { repairImplausibleUpdatedAt?: boolean }
): {
  sessionStartedAt: Date;
  sessionUpdatedAt: Date;
  sessionEndedAt: Date | null;
} {
  return {
    sessionStartedAt:
      maxDate(existing.sessionStartedAt, incoming.sessionStartedAt) ??
      incoming.sessionStartedAt,
    sessionUpdatedAt: options?.repairImplausibleUpdatedAt
      ? incoming.sessionUpdatedAt
      : (maxDate(existing.sessionUpdatedAt, incoming.sessionUpdatedAt) ??
        incoming.sessionUpdatedAt),
    sessionEndedAt: maxDate(existing.sessionEndedAt, incoming.sessionEndedAt),
  };
}

export function resolveGuardedStatus(
  existingStatus: string | null | undefined,
  incomingStatus: string
): string {
  if (
    existingStatus != null &&
    TERMINAL_SESSION_STATUSES.has(normalizeSessionStatus(existingStatus)) &&
    !TERMINAL_SESSION_STATUSES.has(normalizeSessionStatus(incomingStatus))
  ) {
    return existingStatus;
  }
  return incomingStatus;
}

export type ResolveTokenRollupColumnsParams = {
  hasTokenUsage: boolean;
  totals: SessionTotals;
  roundCost: (value: number) => number;
  metadata?: unknown;
  existingTokenRollup?: StoredTokenRollup | null;
  anyRowPriced: boolean;
  hasStoredEstimatedCost?: boolean;
};

export type TokenRollupColumns =
  | {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
      estimatedCost: number | null;
    }
  | {
      inputTokens: number;
      outputTokens: number;
      cacheReadTokens: number;
      cacheWriteTokens: number;
    }
  | { estimatedCost: number }
  | Record<string, never>;

export function resolveTokenRollupColumns(
  params: ResolveTokenRollupColumnsParams
): TokenRollupColumns {
  const {
    hasTokenUsage,
    totals,
    roundCost,
    metadata,
    existingTokenRollup,
    anyRowPriced,
    hasStoredEstimatedCost = false,
  } = params;
  const webSearchCost = sessionWebSearchCostUsd(metadata);
  if (!hasTokenUsage) {
    if (webSearchCost > 0 && !hasStoredTokenCost(existingTokenRollup)) {
      return { estimatedCost: roundCost(webSearchCost) };
    }
    return {};
  }
  const counts = {
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    cacheReadTokens: totals.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens,
  };
  if (anyRowPriced) {
    return {
      ...counts,
      estimatedCost: roundCost(totals.estimatedCost + webSearchCost),
    };
  }
  if (hasStoredEstimatedCost) {
    return counts;
  }
  if (webSearchCost > 0) {
    return { ...counts, estimatedCost: roundCost(webSearchCost) };
  }
  return { ...counts, estimatedCost: null };
}

export const MAX_SESSION_UPDATED_AT_FUTURE_SKEW_MS = MAX_TRUSTED_FUTURE_SKEW_MS;

export type StoredTokenRollup = {
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
};

function hasStoredTokenCost(rollup?: StoredTokenRollup | null): boolean {
  if (!rollup) {
    return false;
  }
  return (
    rollup.inputTokens > 0n ||
    rollup.outputTokens > 0n ||
    rollup.cacheReadTokens > 0n ||
    rollup.cacheWriteTokens > 0n
  );
}

function isImplausiblyFutureSessionUpdatedAt(
  value: Date | null,
  receivedAt: Date
): boolean {
  return (
    value !== null &&
    value.getTime() >
      receivedAt.getTime() + MAX_SESSION_UPDATED_AT_FUTURE_SKEW_MS
  );
}

function isImplausiblyFutureSessionEndedAt(
  value: Date | null,
  receivedAt: Date
): boolean {
  return value !== null && !isWithinTrustedFutureBoundary(value, receivedAt);
}

function resolveSessionPullRequestWriteGate(params: {
  existingSessionUpdatedAt: Date | null;
  incomingSessionUpdatedAt: Date;
  hasPullRequestEvidence: boolean;
  hasSuppressibleWrite: boolean;
  admitsWholeSetReplaceAtTie: boolean;
}): { shouldWrite: boolean; preservedOnTie: boolean } {
  const { existingSessionUpdatedAt, incomingSessionUpdatedAt } = params;
  if (existingSessionUpdatedAt === null) {
    return { shouldWrite: true, preservedOnTie: false };
  }
  const incoming = incomingSessionUpdatedAt.getTime();
  const stored = existingSessionUpdatedAt.getTime();
  if (incoming > stored) {
    return { shouldWrite: true, preservedOnTie: false };
  }
  if (incoming < stored) {
    return { shouldWrite: false, preservedOnTie: false };
  }
  const admitted =
    params.hasPullRequestEvidence || params.admitsWholeSetReplaceAtTie;
  return {
    shouldWrite: admitted,
    preservedOnTie: !admitted && params.hasSuppressibleWrite,
  };
}

export function resolveSessionFreshnessGates(params: {
  existingSessionUpdatedAt: Date | null;
  incomingSessionUpdatedAt: Date;
  receivedAt: Date;
  hasPullRequestBlobEvidence: boolean;
  hasPullRequestLinkEvidence: boolean;
  hasPullRequestBlobWrite: boolean;
  hasPullRequestLinkWrite: boolean;
  isPullRequestListPageZero?: boolean;
  /**
   * ISS-14597: the payload is a page of paged `artifactRefs`, so the link lane
   * is admitted at a tie: page 0 replaces with every PR ref the session
   * declares, and a later page only merges. No legacy build sends the marker.
   */
  isArtifactRefPage?: boolean;
}): {
  shouldUpdateGuardedColumns: boolean;
  shouldUpdatePullRequestsBlob: boolean;
  shouldUpdatePullRequestLinks: boolean;
  didRepairPoisonedWatermark: boolean;
  didPreservePullRequestsOnTie: boolean;
} {
  const {
    existingSessionUpdatedAt,
    incomingSessionUpdatedAt,
    receivedAt,
    hasPullRequestBlobEvidence,
    hasPullRequestLinkEvidence,
    hasPullRequestBlobWrite,
    hasPullRequestLinkWrite,
  } = params;
  const admitsWholeSetReplaceAtTie = params.isPullRequestListPageZero === true;
  const didRepairPoisonedWatermark =
    isImplausiblyFutureSessionUpdatedAt(existingSessionUpdatedAt, receivedAt) &&
    !isImplausiblyFutureSessionUpdatedAt(incomingSessionUpdatedAt, receivedAt);
  const priorWatermark = didRepairPoisonedWatermark
    ? null
    : existingSessionUpdatedAt;
  const blobGate = resolveSessionPullRequestWriteGate({
    existingSessionUpdatedAt: priorWatermark,
    incomingSessionUpdatedAt,
    hasPullRequestEvidence: hasPullRequestBlobEvidence,
    hasSuppressibleWrite: hasPullRequestBlobWrite,
    admitsWholeSetReplaceAtTie,
  });
  const linkGate = resolveSessionPullRequestWriteGate({
    existingSessionUpdatedAt: priorWatermark,
    incomingSessionUpdatedAt,
    hasPullRequestEvidence: hasPullRequestLinkEvidence,
    hasSuppressibleWrite: hasPullRequestLinkWrite,
    admitsWholeSetReplaceAtTie:
      admitsWholeSetReplaceAtTie || params.isArtifactRefPage === true,
  });
  return {
    shouldUpdateGuardedColumns:
      existingSessionUpdatedAt === null ||
      didRepairPoisonedWatermark ||
      incomingSessionUpdatedAt >= existingSessionUpdatedAt,
    shouldUpdatePullRequestsBlob: blobGate.shouldWrite,
    shouldUpdatePullRequestLinks: linkGate.shouldWrite,
    didRepairPoisonedWatermark,
    didPreservePullRequestsOnTie:
      blobGate.preservedOnTie || linkGate.preservedOnTie,
  };
}

export function resolveSessionEndForStatus(
  sessionEndedAt: Date | null,
  resolvedStatus: SessionStatus
): Date | null {
  if (TERMINAL_SESSION_STATUSES.has(resolvedStatus)) {
    return sessionEndedAt;
  }
  return null;
}

export function resolveStorableSessionEnd(
  sessionEndedAt: Date | null,
  receivedAt: Date
): Date | null {
  if (isImplausiblyFutureSessionEndedAt(sessionEndedAt, receivedAt)) {
    return null;
  }
  return sessionEndedAt;
}

export function didRefuseImplausibleSessionEnd(
  payloadSessionEndedAt: Date | null,
  storableSessionEndedAt: Date | null
): boolean {
  return payloadSessionEndedAt !== null && storableSessionEndedAt === null;
}

export function didDropContradictorySessionEnd(
  incomingSessionEndedAt: Date | null,
  committedSessionEndedAt: Date | null
): boolean {
  return incomingSessionEndedAt !== null && committedSessionEndedAt === null;
}

export function resolveNameOverridePatch(
  incomingNameOverride: string | null | undefined,
  storedNameOverride: string | null | undefined
): { nameOverride?: string } {
  if (!incomingNameOverride || storedNameOverride) {
    return {};
  }
  return { nameOverride: incomingNameOverride };
}

export function resolvePriorityPatch(incoming: Priority | null | undefined): {
  priority?: Priority;
} {
  return incoming ? { priority: incoming } : {};
}

export function gateTokenRollupColumns(
  columns: TokenRollupColumns,
  shouldUpdateGuardedColumns: boolean
): TokenRollupColumns {
  return shouldUpdateGuardedColumns ? columns : {};
}
