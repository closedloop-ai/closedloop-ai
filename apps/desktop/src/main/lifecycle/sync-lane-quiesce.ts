export const QuiesceOutcome = {
  Drained: "drained",
  TimedOut: "timed_out",
} as const;
export type QuiesceOutcome =
  (typeof QuiesceOutcome)[keyof typeof QuiesceOutcome];

export type QuiescibleSyncLaneService = {
  quiesce(budgetMs: number, deps?: QuiesceTimerDeps): Promise<QuiesceOutcome>;
};

export type QuiescibleLane = {
  readonly name: string;
  quiesce(budgetMs: number): Promise<QuiesceOutcome>;
};

export type QuiesceTimerDeps = {
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
};

export class BackgroundTaskTracker {
  private readonly pending = new Set<Promise<void>>();

  track(work: Promise<unknown>): void {
    let markSettled: () => void = () => {};
    const settled = new Promise<void>((resolve) => {
      markSettled = resolve;
    });
    this.pending.add(settled);
    const finish = (): void => {
      markSettled();
      this.pending.delete(settled);
    };
    work.then(finish, finish);
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  quiesce(
    budgetMs: number,
    deps: QuiesceTimerDeps = {}
  ): Promise<QuiesceOutcome> {
    const snapshot = [...this.pending];
    if (snapshot.length === 0) {
      return Promise.resolve(QuiesceOutcome.Drained);
    }
    const setTimeoutFn = deps.setTimeoutFn ?? setTimeout;
    const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout;
    let budgetTimer: ReturnType<typeof setTimeout> | null = null;
    const expired = new Promise<QuiesceOutcome>((resolve) => {
      budgetTimer = setTimeoutFn(
        () => resolve(QuiesceOutcome.TimedOut),
        budgetMs
      );
      unrefTimer(budgetTimer);
    });
    const drained = Promise.all(snapshot).then(() => QuiesceOutcome.Drained);
    return Promise.race([drained, expired]).finally(() => {
      if (budgetTimer != null) {
        clearTimeoutFn(budgetTimer);
      }
    });
  }
}

export async function quiesceSyncLanes(
  lanes: readonly QuiescibleLane[],
  budgetMs: number
): Promise<readonly string[]> {
  if (lanes.length === 0) {
    return [];
  }
  const outcomes = await Promise.all(
    lanes.map(async (lane) => {
      try {
        return { name: lane.name, outcome: await lane.quiesce(budgetMs) };
      } catch {
        return { name: lane.name, outcome: QuiesceOutcome.TimedOut };
      }
    })
  );
  const unquiesced: string[] = [];
  for (const { name, outcome } of outcomes) {
    if (outcome === QuiesceOutcome.TimedOut) {
      unquiesced.push(name);
    }
  }
  return unquiesced;
}

export const SYNC_LANE_QUIESCE_BUDGET_MS = 2000;

export const TRANSCRIPT_SYNC_LANE_NAME = "transcriptSync.quiesce";

export function quiesceDesktopSyncLanes(
  transcriptSync: QuiescibleSyncLaneService | null | undefined,
  budgetMs: number = SYNC_LANE_QUIESCE_BUDGET_MS,
  deps: QuiesceTimerDeps = {}
): Promise<readonly string[]> {
  const lanes: QuiescibleLane[] = [];
  if (transcriptSync) {
    lanes.push({
      name: TRANSCRIPT_SYNC_LANE_NAME,
      quiesce: (ms) => transcriptSync.quiesce(ms, deps),
    });
  }
  return quiesceSyncLanes(lanes, budgetMs);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  const maybeUnref = (timer as { unref?: () => void }).unref;
  if (typeof maybeUnref === "function") {
    maybeUnref.call(timer);
  }
}
