export const AGENT_SESSION_UPSERT_TX_TIMEOUT_MS = 30_000;
export const AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS = 5000;

const MIN_SLICE_TRANSACTION_MS = AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS;

export const SessionIngestWorkBudget = {
  RuntimeMs: 20_000,

  SliceReserveMs:
    AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS + MIN_SLICE_TRANSACTION_MS,
  /**
   * Distinct branch identities one session's slice materializes INLINE, inside
   * its own write transaction.
   *
   * The branch lane awaits `ensureBranchArtifactRow` once per distinct identity
   * folded from that session's whole `artifactRefs` array, so its round-trip
   * count is the array's — the monitored-activity persist runs later, is
   * uncapped since ISS-9860, and bounds nothing here (whitlockk, #5990).
   * Overflow is not dropped: it is enqueued into ISS-8001's durable branch
   * materialization retry store and materialized by the cron drain.
   *
   * 100 was the desktop's per-session ref cut until ISS-14597 removed it, so a
   * session writing more than 100 branches now reaches the deferral path.
   */
  BranchMaterializationsPerSession: 100,
} as const;

export function resolveSessionIngestSliceBudget(
  startedAtMs: number,
  nowMs: number
): SessionIngestSliceBudget {
  const remainingMs = remainingSessionIngestRuntimeMs(startedAtMs, nowMs);
  if (remainingMs < SessionIngestWorkBudget.SliceReserveMs) {
    return { defer: true };
  }
  return {
    defer: false,
    transactionTimeoutMs: Math.min(
      AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
      remainingMs - AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS
    ),
  };
}

function remainingSessionIngestRuntimeMs(
  startedAtMs: number,
  nowMs: number
): number {
  const elapsedMs = nowMs - startedAtMs;
  return Math.min(
    SessionIngestWorkBudget.RuntimeMs,
    Math.max(0, SessionIngestWorkBudget.RuntimeMs - elapsedMs)
  );
}

export type SessionIngestSliceBudget =
  | { defer: true }
  | { defer: false; transactionTimeoutMs: number };
