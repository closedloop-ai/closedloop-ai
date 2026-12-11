import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  deadLetterRetryDelayMs,
  MAX_DEAD_LETTERED_IDS,
} from "./agent-session-sync-backoff-policy.js";
import { CHUNK_VALIDATION_FAILED_REASON } from "./agent-session-sync-validation-failure.js";

export type DeadLetterLifecycleDeps = {
  deadLetteredIds: Map<string, number>;
  deadLetterCountById: Map<string, number>;
  chunkValidationCycleById: Map<string, number>;
  ackOmittedCycleById: Map<string, number>;
  backfillQueue: string[];
  backfillQueuedIds: Set<string>;
  incrementalQueue: string[];
  incrementalQueuedIds: Set<string>;
  hasPendingChunks: () => boolean;
  isHistoricalBackfillEnabled: () => boolean;
  wasDeadLetterRevisitedThisIdleCycle: () => boolean;
  setDeadLetterRevisitedThisIdleCycle: (revisited: boolean) => void;
  clearFailureStateForId: (id: string) => void;
  recordOutboxDeadLetter: (
    id: string,
    reason: string,
    attemptCount: number,
    permanentAttemptCount: number | null,
    deadLetterRecoveryCount: number | null
  ) => void;
  recordOutboxReEnqueue: (id: string) => Promise<boolean>;
  logInfo: (message: string) => void;
  logWarn: (message: string) => void;
};

export function markDeadLettered(
  id: string,
  recoverable: boolean,
  reason: string,
  attemptCount: number,
  permanentAttemptCount: number | null,
  deps: DeadLetterLifecycleDeps
): void {
  let deadLetterCount = 0;
  if (recoverable) {
    deadLetterCount = (deps.deadLetterCountById.get(id) ?? 0) + 1;
    deps.deadLetterCountById.set(id, deadLetterCount);
    if (reason === CHUNK_VALIDATION_FAILED_REASON) {
      const cycles = (deps.chunkValidationCycleById.get(id) ?? 0) + 1;
      deps.chunkValidationCycleById.set(id, cycles);
    }
    if (reason === SyncReason.AckOmitted) {
      const cycles = (deps.ackOmittedCycleById.get(id) ?? 0) + 1;
      deps.ackOmittedCycleById.set(id, cycles);
    }
  }
  deps.deadLetteredIds.set(
    id,
    recoverable
      ? Date.now() + deadLetterRetryDelayMs(deadLetterCount)
      : Number.POSITIVE_INFINITY
  );
  enforceDeadLetterCap(deps);
  deps.recordOutboxDeadLetter(
    id,
    reason,
    attemptCount,
    permanentAttemptCount,
    recoverable ? deadLetterCount : null
  );
}

export function enforceDeadLetterCap(deps: DeadLetterLifecycleDeps): void {
  if (deps.deadLetteredIds.size <= MAX_DEAD_LETTERED_IDS) {
    return;
  }
  const inFlight = evictionHandoffsInFlight(deps);
  const starting =
    deps.deadLetteredIds.size - MAX_DEAD_LETTERED_IDS - inFlight.size;
  if (starting <= 0) {
    return;
  }
  const evicting: string[] = [];
  for (const oldest of deps.deadLetteredIds.keys()) {
    if (evicting.length >= starting) {
      break;
    }
    if (!inFlight.has(oldest)) {
      evicting.push(oldest);
    }
  }
  if (evicting.length === 0) {
    return;
  }
  for (const id of evicting) {
    inFlight.add(id);
  }
  logEvictionRequested(evicting, deps);
  Promise.all(evicting.map((id) => releaseEvictedId(id, inFlight, deps)))
    .then((released) => {
      const stranded = released.filter((ok) => !ok).length;
      if (stranded > 0) {
        deps.logWarn(
          `${stranded} of ${evicting.length} evicted dead-lettered agent session(s) could not be ` +
            "handed back to the durable pending outbox; they stay in the in-memory dead-letter " +
            "set (nothing dropped) and the next cap pass retries the hand-off"
        );
      }
    })
    .catch(() => {});
}

export function recoverExpiredDeadLetters(
  nowMs: number,
  deps: DeadLetterLifecycleDeps
): void {
  const recovered: string[] = [];
  for (const [id, retryAfterMs] of deps.deadLetteredIds) {
    if (retryAfterMs > nowMs) {
      continue;
    }
    deps.deadLetteredIds.delete(id);
    deps.clearFailureStateForId(id);
    ignoreReEnqueueConfirmation(id, deps);
    reEnqueueOntoBackfill(id, deps);
    recovered.push(id);
  }
  if (recovered.length > 0) {
    deps.logWarn(
      `re-enqueued ${recovered.length} dead-lettered agent session(s) whose ` +
        `progressive retry window elapsed; ids: ${recovered.join(", ")}; ` +
        `remaining deadLettered=${deps.deadLetteredIds.size}`
    );
  }
}

export function promoteDeadLetterIfIdle(deps: DeadLetterLifecycleDeps): void {
  if (
    !deps.isHistoricalBackfillEnabled() ||
    deps.wasDeadLetterRevisitedThisIdleCycle() ||
    deps.incrementalQueue.length > 0 ||
    deps.backfillQueue.length > 0 ||
    deps.hasPendingChunks() ||
    deps.deadLetteredIds.size === 0
  ) {
    return;
  }
  const id = firstPermanentlyStuckId(deps);
  if (id === null) {
    return;
  }
  deps.setDeadLetterRevisitedThisIdleCycle(true);
  deps.deadLetteredIds.delete(id);
  deps.clearFailureStateForId(id);
  ignoreReEnqueueConfirmation(id, deps);
  reEnqueueOntoBackfill(id, deps);
  deps.logInfo(
    "revisiting 1 set-aside dead-lettered agent session after backfill drained; " +
      `id: ${id}; remaining deadLettered=${deps.deadLetteredIds.size}`
  );
}

export function resetDeadLetterRevisitAfterDrainedAck(
  deps: DeadLetterLifecycleDeps
): void {
  if (
    deps.wasDeadLetterRevisitedThisIdleCycle() &&
    deps.deadLetteredIds.size > 0 &&
    deps.incrementalQueue.length === 0 &&
    deps.backfillQueue.length === 0 &&
    !deps.hasPendingChunks()
  ) {
    deps.setDeadLetterRevisitedThisIdleCycle(false);
  }
}

function firstPermanentlyStuckId(deps: DeadLetterLifecycleDeps): string | null {
  for (const [candidateId, retryAfterMs] of deps.deadLetteredIds) {
    if (retryAfterMs === Number.POSITIVE_INFINITY) {
      return candidateId;
    }
  }
  return null;
}

function reEnqueueOntoBackfill(
  id: string,
  deps: DeadLetterLifecycleDeps
): void {
  if (deps.backfillQueuedIds.has(id) || deps.incrementalQueuedIds.has(id)) {
    return;
  }
  deps.backfillQueuedIds.add(id);
  deps.backfillQueue.push(id);
}

const EVICTION_LOG_ID_SAMPLE = 20;

const EVICTION_HANDOFFS_IN_FLIGHT = new WeakMap<
  Map<string, number>,
  Set<string>
>();

function evictionHandoffsInFlight(deps: DeadLetterLifecycleDeps): Set<string> {
  const existing = EVICTION_HANDOFFS_IN_FLIGHT.get(deps.deadLetteredIds);
  if (existing) {
    return existing;
  }
  const created = new Set<string>();
  EVICTION_HANDOFFS_IN_FLIGHT.set(deps.deadLetteredIds, created);
  return created;
}

async function releaseEvictedId(
  id: string,
  inFlight: Set<string>,
  deps: DeadLetterLifecycleDeps
): Promise<boolean> {
  let handedOff = false;
  try {
    handedOff = await deps.recordOutboxReEnqueue(id);
  } catch {
    handedOff = false;
  } finally {
    inFlight.delete(id);
  }
  if (!handedOff) {
    return false;
  }
  deps.deadLetteredIds.delete(id);
  deps.deadLetterCountById.delete(id);
  deps.chunkValidationCycleById.delete(id);
  deps.ackOmittedCycleById.delete(id);
  return true;
}

function ignoreReEnqueueConfirmation(
  id: string,
  deps: DeadLetterLifecycleDeps
): void {
  deps.recordOutboxReEnqueue(id).catch(() => {});
}

function logEvictionRequested(
  evicting: string[],
  deps: DeadLetterLifecycleDeps
): void {
  const shown = evicting.slice(0, EVICTION_LOG_ID_SAMPLE);
  const omitted = evicting.length - shown.length;
  deps.logWarn(
    `dead-letter set exceeded ${MAX_DEAD_LETTERED_IDS}; requested a durable re-pend for the ` +
      `${evicting.length} oldest dead-lettered agent session(s), each of which leaves the ` +
      `in-memory set only once its re-pend is confirmed; ids: ${shown.join(", ")}` +
      `${omitted > 0 ? ` (+${omitted} more)` : ""}`
  );
}
