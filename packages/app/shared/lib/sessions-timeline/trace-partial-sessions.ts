import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  type BranchTraceSessionHydration,
  BranchTraceSessionHydrationState,
  type BranchTraceState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";

export function traceWithPartialSessions(
  result: BranchTraceResult | null | undefined
): BranchTraceResult | null {
  return result ?? null;
}

export function traceWithoutPartialSessions(
  result: BranchTraceResult | null | undefined
): BranchTraceResult | null {
  if (!result) {
    return null;
  }
  const withheldSessionIds = partialSessionIds(result.sessions);
  if (withheldSessionIds.size === 0) {
    return result;
  }
  const sessions = result.sessions.map((session) =>
    withheldSessionIds.has(session.identity.artifactId)
      ? withheldSession(session)
      : session
  );
  const loadedCount = sessions.filter(
    (session) => session.state === BranchTraceSessionHydrationState.Loaded
  ).length;
  return {
    ...result,
    items: result.items.filter(
      (item) => item.type !== "idle" && !withheldSessionIds.has(item.sessionId)
    ),
    sessions,
    completeness: withheldCompleteness(result.completeness, loadedCount),
    aggregateCompleteness: withheldCompleteness(
      result.aggregateCompleteness,
      loadedCount
    ),
  };
}

export function unreadableTraceItemCount(
  traceState: Pick<BranchTraceState, "sessions"> | null | undefined
): number {
  if (!traceState) {
    return 0;
  }
  let total = 0;
  for (const session of traceState.sessions) {
    if (session.state === BranchTraceSessionHydrationState.Loaded) {
      total += session.unreadableItemCount ?? 0;
    }
  }
  return total;
}

function partialSessionIds(
  sessions: readonly BranchTraceSessionHydration[]
): Set<string> {
  const ids = new Set<string>();
  for (const session of sessions) {
    if (
      session.state === BranchTraceSessionHydrationState.Loaded &&
      (session.unreadableItemCount ?? 0) > 0
    ) {
      ids.add(session.identity.artifactId);
    }
  }
  return ids;
}

function withheldSession(
  session: BranchTraceSessionHydration
): BranchTraceSessionHydration {
  return {
    identity: session.identity,
    state: BranchTraceSessionHydrationState.Unavailable,
    reason: BranchTraceUnavailableReason.Malformed,
  };
}

function withheldCompleteness(
  completeness: BranchTraceResult["completeness"],
  loadedCount: number
): BranchTraceResult["completeness"] {
  if (loadedCount === 0) {
    return {
      ...completeness,
      state: BranchTraceCompletenessState.Unavailable,
      reason: completeness.reason ?? BranchTraceUnavailableReason.Malformed,
    };
  }
  return {
    ...completeness,
    state: BranchTraceCompletenessState.Incomplete,
  };
}
