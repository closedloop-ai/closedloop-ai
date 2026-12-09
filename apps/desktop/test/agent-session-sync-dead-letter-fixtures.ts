import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { afterEach, beforeEach, vi } from "vitest";
import type { DeadLetterLifecycleDeps } from "../src/main/agent-sync/agent-session-sync-dead-letter-lifecycle.js";

export const FIXED_NOW_MS = Date.UTC(2026, 7, 22, 12, 0, 0);

export const TRANSIENT_REASON = SyncReason.RateLimited;
export const DETERMINISTIC_REASON = SyncReason.LocallyOversized;

export type OutboxDeadLetterCall = {
  id: string;
  reason: string;
  attemptCount: number;
};

export type LifecycleScalars = {
  pendingChunks: boolean;
  backfillEnabled: boolean;
  revisited: boolean;
};

export type Harness = {
  deps: DeadLetterLifecycleDeps;
  scalars: LifecycleScalars;
  cleared: string[];
  outboxDeadLetters: OutboxDeadLetterCall[];
  outboxReEnqueues: string[];
  warnings: string[];
  guardWrites: boolean[];
  handoff: { respond: (id: string) => Promise<boolean> };
};

export function pinLifecycleClock(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}

export function makeHarness(): Harness {
  const cleared: string[] = [];
  const outboxDeadLetters: OutboxDeadLetterCall[] = [];
  const outboxReEnqueues: string[] = [];
  const warnings: string[] = [];
  const guardWrites: boolean[] = [];
  const handoff = { respond: (_id: string) => Promise.resolve(true) };
  const scalars: LifecycleScalars = {
    pendingChunks: false,
    backfillEnabled: true,
    revisited: false,
  };
  const deps: DeadLetterLifecycleDeps = {
    deadLetteredIds: new Map<string, number>(),
    deadLetterCountById: new Map<string, number>(),
    chunkValidationCycleById: new Map<string, number>(),
    ackOmittedCycleById: new Map<string, number>(),
    backfillQueue: [],
    backfillQueuedIds: new Set<string>(),
    incrementalQueue: [],
    incrementalQueuedIds: new Set<string>(),
    hasPendingChunks: () => scalars.pendingChunks,
    isHistoricalBackfillEnabled: () => scalars.backfillEnabled,
    wasDeadLetterRevisitedThisIdleCycle: () => scalars.revisited,
    setDeadLetterRevisitedThisIdleCycle: (revisited) => {
      guardWrites.push(revisited);
      scalars.revisited = revisited;
    },
    clearFailureStateForId: (id) => cleared.push(id),
    recordOutboxDeadLetter: (id, reason, attemptCount) =>
      outboxDeadLetters.push({ id, reason, attemptCount }),
    recordOutboxReEnqueue: (id) => {
      outboxReEnqueues.push(id);
      return handoff.respond(id);
    },
    logInfo: () => undefined,
    logWarn: (message) => warnings.push(message),
  };
  return {
    deps,
    scalars,
    cleared,
    outboxDeadLetters,
    outboxReEnqueues,
    warnings,
    guardWrites,
    handoff,
  };
}

export function allPerIdMaps(
  deps: DeadLetterLifecycleDeps
): Array<{ label: string; map: Map<string, number> }> {
  return [
    { label: "deadLetteredIds", map: deps.deadLetteredIds },
    { label: "deadLetterCountById", map: deps.deadLetterCountById },
    { label: "chunkValidationCycleById", map: deps.chunkValidationCycleById },
    { label: "ackOmittedCycleById", map: deps.ackOmittedCycleById },
  ];
}

export function seedDeadLetters(harness: Harness, count: number): void {
  for (let index = 0; index < count; index++) {
    const id = `dl-${index}`;
    harness.deps.deadLetteredIds.set(id, Number.POSITIVE_INFINITY);
    harness.deps.deadLetterCountById.set(id, 1);
    harness.deps.chunkValidationCycleById.set(id, 1);
    harness.deps.ackOmittedCycleById.set(id, 1);
  }
}

export function drainBackfillLane(deps: DeadLetterLifecycleDeps): string[] {
  const drained = [...deps.backfillQueue];
  deps.backfillQueue.length = 0;
  deps.backfillQueuedIds.clear();
  return drained;
}

const HANDOFF_MICROTASK_TURNS = 24;

export async function settleHandoffs(): Promise<void> {
  for (let turn = 0; turn < HANDOFF_MICROTASK_TURNS; turn++) {
    await Promise.resolve();
  }
}
