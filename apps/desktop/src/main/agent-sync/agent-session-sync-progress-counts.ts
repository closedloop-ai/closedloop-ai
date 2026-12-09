import type { AgentSessionStartupCatchUp } from "../../shared/startup-catch-up-contract.js";
import type { AgentSessionSyncProgress } from "./agent-session-sync-service-options.js";

export function pickReadyCandidates(
  input: ReadyQueueInput & { limit: number }
): string[] {
  const result: string[] = [];
  for (const id of input.queue) {
    if (isDeferred(input, id)) {
      continue;
    }
    result.push(id);
    if (result.length >= input.limit) {
      break;
    }
  }
  return result;
}

export function countReadyCandidates(input: ReadyQueueInput): number {
  let ready = 0;
  for (const id of input.queue) {
    if (!isDeferred(input, id)) {
      ready += 1;
    }
  }
  return ready;
}

export function buildAgentSessionSyncProgress(
  input: SessionProgressInput
): AgentSessionSyncProgress {
  const pendingBackfillSessions = input.backfillQueue.length;
  const pendingIncrementalSessions = input.incrementalQueue.length;
  const identified = input.sourceKey !== null;
  const sourceMatchesHydrated =
    identified && input.sourceKey === input.hydratedSourceKey;
  const queuesDrained =
    pendingBackfillSessions === 0 &&
    pendingIncrementalSessions === 0 &&
    !input.hasPendingParts;
  const caughtUp =
    sourceMatchesHydrated && input.initialBackfillPassRun && queuesDrained;
  return {
    identified,
    pendingBackfillSessions,
    pendingIncrementalSessions,
    ...attributableCounts(input, sourceMatchesHydrated, caughtUp),
    sendingSessions:
      sourceMatchesHydrated && input.initialBackfillPassRun
        ? countSendingSessions(input)
        : null,
    backfilling: pendingBackfillSessions > 0,
    caughtUp,
    deadLetteredSessions: input.deadLetteredSessions,
    deadLetteredComponents: input.deadLetteredComponents,
    ...(sourceMatchesHydrated && input.startupCatchUp !== null
      ? { startupCatchUp: input.startupCatchUp }
      : {}),
  };
}

type ReadyQueueInput = {
  queue: readonly string[];
  nextRetryAfterMs: ReadonlyMap<string, number>;
  nowMs: number;
};

export type SessionProgressInput = {
  backfillQueue: readonly string[];
  incrementalQueue: readonly string[];
  nextRetryAfterMs: ReadonlyMap<string, number>;
  nowMs: number;
  hasPendingParts: boolean;
  sendingIds: readonly string[];
  sourceKey: string | null;
  hydratedSourceKey: string | null;
  initialBackfillPassRun: boolean;
  delivered: number;
  inFlightHighWater: number;
  deadLetteredSessions: number;
  deadLetteredComponents: number;
  startupCatchUp: AgentSessionStartupCatchUp | null;
};

function attributableCounts(
  input: SessionProgressInput,
  sourceMatchesHydrated: boolean,
  caughtUp: boolean
): Pick<
  AgentSessionSyncProgress,
  | "readyBackfillSessions"
  | "readyIncrementalSessions"
  | "deliveredSessions"
  | "inFlightTotalSessions"
> {
  if (!sourceMatchesHydrated) {
    return {
      readyBackfillSessions: null,
      readyIncrementalSessions: null,
      deliveredSessions: null,
      inFlightTotalSessions: null,
    };
  }
  const readyBackfillSessions = countReadyCandidates({
    queue: input.backfillQueue,
    nextRetryAfterMs: input.nextRetryAfterMs,
    nowMs: input.nowMs,
  });
  const readyIncrementalSessions = countReadyCandidates({
    queue: input.incrementalQueue,
    nextRetryAfterMs: input.nextRetryAfterMs,
    nowMs: input.nowMs,
  });
  const inFlight =
    input.delivered + readyBackfillSessions + readyIncrementalSessions;
  return {
    readyBackfillSessions,
    readyIncrementalSessions,
    deliveredSessions: input.delivered,
    inFlightTotalSessions: caughtUp
      ? inFlight
      : Math.max(input.inFlightHighWater, inFlight),
  };
}

function countSendingSessions(
  input: Pick<
    SessionProgressInput,
    "sendingIds" | "backfillQueue" | "incrementalQueue"
  >
): number {
  if (input.sendingIds.length === 0) {
    return 0;
  }
  const sending = new Set(input.sendingIds);
  const queued = new Set<string>();
  for (const queue of [input.backfillQueue, input.incrementalQueue]) {
    for (const id of queue) {
      if (sending.has(id)) {
        queued.add(id);
      }
    }
  }
  return queued.size;
}

function isDeferred(
  input: Pick<ReadyQueueInput, "nextRetryAfterMs" | "nowMs">,
  id: string
): boolean {
  const deadline = input.nextRetryAfterMs.get(id);
  return deadline !== undefined && deadline > input.nowMs;
}
