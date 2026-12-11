import { log } from "@repo/observability/log";
import { flushLogsWithDeadline } from "@repo/observability/shutdown";

export const SHUTDOWN_DEADLINE_EXCEEDED_EVENT =
  "doc_sync.shutdown_deadline_exceeded";
export const SHUTDOWN_FAILED_EVENT = "doc_sync.shutdown_failed";

export type ShutdownDeps = {
  destroy: () => Promise<void>;
  stopGauges?: () => void;
  drainOwner?: () => Promise<void>;
  leaveOwnerTargets?: () => Promise<void>;
  closeStorage?: () => Promise<void>;
  flushCallbacks?: (deadlineMs: number) => Promise<void>;
  deadlineMs: number;
  flushLogs?: (deadlineMs: number) => Promise<void>;
  now?: () => number;
};

export function createShutdown({
  destroy,
  stopGauges,
  drainOwner,
  leaveOwnerTargets,
  closeStorage,
  flushCallbacks,
  deadlineMs,
  flushLogs = flushLogsWithDeadline,
  now = Date.now,
}: ShutdownDeps): () => Promise<void> {
  let inFlight: Promise<void> | undefined;

  const run = async (): Promise<void> => {
    stopGauges?.();
    const startedAt = now();
    const destroyMs = destroyBudgetMs(deadlineMs);
    const stage = (
      step: ShutdownStep,
      work: (remainingMs: number) => Promise<void>
    ) => {
      const remainingMs = Math.max(0, destroyMs - (now() - startedAt));
      return runStage(step, () => work(remainingMs), {
        deadlineMs,
        destroyMs,
        remainingMs,
      });
    };
    if (drainOwner) {
      await stage(ShutdownStep.DrainOwner, drainOwner);
    }
    const leaving =
      leaveOwnerTargets &&
      stage(ShutdownStep.LeaveOwnerTargets, leaveOwnerTargets);
    await stage(ShutdownStep.Destroy, destroy);
    if (closeStorage) {
      await stage(ShutdownStep.CloseStorage, closeStorage);
    }
    if (flushCallbacks) {
      await stage(ShutdownStep.FlushCallbacks, flushCallbacks);
    }
    await leaving;
    await flushLogs(Math.max(0, deadlineMs - (now() - startedAt)));
  };

  return () => {
    inFlight ??= run();
    return inFlight;
  };
}

export function destroyBudgetMs(deadlineMs: number): number {
  return (
    deadlineMs - Math.min(LOG_FLUSH_RESERVE_MAX_MS, Math.floor(deadlineMs / 4))
  );
}

const LOG_FLUSH_RESERVE_MAX_MS = 5000;

export const ShutdownStep = {
  DrainOwner: "drain_owner",
  LeaveOwnerTargets: "leave_owner_targets",
  Destroy: "destroy",
  CloseStorage: "close_storage",
  FlushCallbacks: "flush_callbacks",
} as const;
type ShutdownStep = (typeof ShutdownStep)[keyof typeof ShutdownStep];

async function runStage(
  step: ShutdownStep,
  work: () => Promise<void>,
  budget: { deadlineMs: number; destroyMs: number; remainingMs: number }
): Promise<void> {
  try {
    const outcome = await raceDeadline(work(), budget.remainingMs);
    if (outcome === DestroyOutcome.DeadlineExceeded) {
      log.error("Doc sync shutdown deadline exceeded", {
        event: SHUTDOWN_DEADLINE_EXCEEDED_EVENT,
        step,
        deadlineMs: budget.deadlineMs,
        destroyMs: budget.destroyMs,
      });
    }
  } catch (error) {
    log.error("Doc sync shutdown failed", {
      event: SHUTDOWN_FAILED_EVENT,
      step,
      error,
    });
  }
}

const DestroyOutcome = {
  Destroyed: "destroyed",
  DeadlineExceeded: "deadline_exceeded",
} as const;
type DestroyOutcome = (typeof DestroyOutcome)[keyof typeof DestroyOutcome];

function raceDeadline(
  destroyed: Promise<void>,
  deadlineMs: number
): Promise<DestroyOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<DestroyOutcome>((resolve) => {
    timer = setTimeout(
      () => resolve(DestroyOutcome.DeadlineExceeded),
      deadlineMs
    );
  });
  return Promise.race([
    destroyed.then(() => DestroyOutcome.Destroyed),
    deadline,
  ]).finally(() => clearTimeout(timer));
}
