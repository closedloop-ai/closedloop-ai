import type {
  Importer,
  ImportResult,
} from "../../dashboard/agent-dashboard-db-types.js";
import { isDurableImportProgress } from "../../dashboard/agent-dashboard-db-types.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
} from "../../database/write-queue.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness, NormalizedSession } from "../types.js";

export function importSessionBounded(
  importer: Importer,
  log: (message: string) => void,
  session: NormalizedSession,
  harness: Harness,
  source: string,
  timeoutMs: number,
  onTimeout?: () => void,
  onUndispatchedTimeout?: () => void,
  parsePolicy?: ParsePolicy
): Promise<ImportResult> {
  return new Promise<ImportResult>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout;
    const rearm = createUndispatchedRearmBudget(timeoutMs);
    const late = createLateSettleWatch();
    const resolveTimedOut = (): void => {
      resolve({ skipped: false, reactivated: false, failed: true });
    };
    const onDeadline = (): void => {
      if (settled) {
        return;
      }
      probeUndispatchedWrite(importer, session.sessionId)
        .then((probe) => {
          if (settled) {
            return;
          }
          const grantedMs = rearm.grant(probe);
          if (grantedMs === null) {
            expire();
            return;
          }
          log(
            `historical import for session ${session.sessionId} (${harness}, ${source}) reached its bound without its write dispatching; waiting another ${grantedMs}ms (${rearm.spentMs()}/${rearm.budgetMs()}ms granted)`
          );
          timer = setTimeout(onDeadline, grantedMs);
          timer.unref?.();
        })
        .catch(expire);
    };
    const expire = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      classifyTimeoutEviction(importer, session.sessionId, timeoutMs)
        .then(async (outcome) => {
          const committed = await late.awaitDurableCompletion(
            outcome,
            timeoutMs
          );
          if (committed) {
            log(
              `historical import for session ${session.sessionId} (${harness}, ${source}) exceeded ${timeoutMs}ms but its write COMMITTED durably; the source is treated as imported`
            );
            resolve(committed);
            return;
          }
          log(
            `historical import for session ${session.sessionId} (${harness}, ${source}) exceeded ${timeoutMs}ms and was skipped this pass; the source is left unmarked to retry on the next launch`
          );
          if (isChargeableEviction(outcome)) {
            onTimeout?.();
          } else {
            onUndispatchedTimeout?.();
          }
          resolveTimedOut();
        })
        .catch(resolveTimedOut);
    };
    timer = setTimeout(onDeadline, timeoutMs);
    timer.unref?.();
    const finish = (result: ImportResult): void => {
      if (settled) {
        late.note(result);
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const fail = (error: unknown): void => {
      if (settled) {
        late.note(null);
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    try {
      Promise.resolve(
        importer.importSession(session, harness, parsePolicy)
      ).then(finish, fail);
    } catch (error) {
      fail(error);
    }
  });
}

export const IMPORT_EVICTION_CLASSIFY_TIMEOUT_MS = 5000;

function classifyTimeoutEviction(
  importer: Importer,
  sessionId: string,
  timeoutMs: number
): Promise<WriteQueueCancelOutcome | null> {
  let outcome: WriteQueueCancelOutcome | Promise<WriteQueueCancelOutcome>;
  try {
    outcome =
      importer.cancelInFlightWrite?.(
        sessionId,
        new Error(
          `historical import for session ${sessionId} evicted after ${timeoutMs}ms`
        )
      ) ?? WriteQueueCancelOutcome.None;
  } catch {
    return Promise.resolve(null);
  }
  if (typeof outcome === "string") {
    return Promise.resolve(outcome);
  }
  const pending = outcome;
  return new Promise<WriteQueueCancelOutcome | null>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const settle = (settledOutcome: WriteQueueCancelOutcome | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(settledOutcome);
    };
    timer = setTimeout(() => settle(null), IMPORT_EVICTION_CLASSIFY_TIMEOUT_MS);
    timer.unref?.();
    pending.then(settle, () => settle(null));
  });
}

function isChargeableEviction(
  outcome: WriteQueueCancelOutcome | null
): boolean {
  return outcome !== WriteQueueCancelOutcome.Queued;
}

export const IMPORT_TIMEOUT_DURABLE_SETTLE_GRACE_MS = 2000;

function durableSettleGraceMs(timeoutMs: number): number {
  return Math.min(IMPORT_TIMEOUT_DURABLE_SETTLE_GRACE_MS, timeoutMs);
}

function evictionLeftWriteIntact(
  outcome: WriteQueueCancelOutcome | null
): boolean {
  return outcome === WriteQueueCancelOutcome.None;
}

function durableCompletion(result: ImportResult | null): ImportResult | null {
  if (result && isDurableImportProgress(result) && result.incomplete !== true) {
    return result;
  }
  return null;
}

function createLateSettleWatch(): {
  note(result: ImportResult | null): void;
  awaitDurableCompletion(
    outcome: WriteQueueCancelOutcome | null,
    timeoutMs: number
  ): Promise<ImportResult | null>;
} {
  let noted = false;
  let recorded: ImportResult | null = null;
  let waiter: ((result: ImportResult | null) => void) | null = null;
  return {
    note(result: ImportResult | null): void {
      noted = true;
      recorded = result;
      waiter?.(result);
    },
    awaitDurableCompletion(
      outcome: WriteQueueCancelOutcome | null,
      timeoutMs: number
    ): Promise<ImportResult | null> {
      if (!evictionLeftWriteIntact(outcome)) {
        return Promise.resolve(null);
      }
      if (noted) {
        return Promise.resolve(durableCompletion(recorded));
      }
      return new Promise<ImportResult | null>((resolve) => {
        let settled = false;
        let timer: NodeJS.Timeout | null = null;
        const settle = (result: ImportResult | null): void => {
          if (settled) {
            return;
          }
          settled = true;
          waiter = null;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          resolve(durableCompletion(result));
        };
        waiter = settle;
        timer = setTimeout(() => settle(null), durableSettleGraceMs(timeoutMs));
        timer.unref?.();
      });
    },
  };
}

export const MAX_UNDISPATCHED_IMPORT_BOUND_REARMS = 2;

export const UNDISPATCHED_REARM_REVALIDATE_MS = 5000;

function undispatchedRearmBudgetMs(timeoutMs: number): number {
  return timeoutMs * MAX_UNDISPATCHED_IMPORT_BOUND_REARMS;
}

function createUndispatchedRearmBudget(timeoutMs: number): {
  grant(probe: WriteDispatchProbe | null): number | null;
  spentMs(): number;
  budgetMs(): number;
} {
  const budget = undispatchedRearmBudgetMs(timeoutMs);
  let spent = 0;
  let observedTaskSeq: number | null = null;
  return {
    grant(probe: WriteDispatchProbe | null): number | null {
      if (probe?.state !== WriteDispatchState.Queued) {
        return null;
      }
      if (observedTaskSeq !== null && probe.taskSeq !== observedTaskSeq) {
        return null;
      }
      observedTaskSeq = probe.taskSeq;
      const remaining = budget - spent;
      if (remaining <= 0) {
        return null;
      }
      const slice = Math.min(
        remaining,
        timeoutMs,
        UNDISPATCHED_REARM_REVALIDATE_MS
      );
      spent += slice;
      return slice;
    },
    spentMs: () => spent,
    budgetMs: () => budget,
  };
}

function probeUndispatchedWrite(
  importer: Importer,
  sessionId: string
): Promise<WriteDispatchProbe | null> {
  let answer: WriteDispatchProbe | Promise<WriteDispatchProbe> | undefined;
  try {
    answer = importer.hasUndispatchedWrite?.(sessionId);
  } catch {
    return Promise.resolve(null);
  }
  if (answer === undefined) {
    return Promise.resolve(null);
  }
  if (!(answer instanceof Promise)) {
    return Promise.resolve(answer);
  }
  const pending = answer;
  return new Promise<WriteDispatchProbe | null>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const settle = (value: WriteDispatchProbe | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(value);
    };
    timer = setTimeout(() => settle(null), IMPORT_EVICTION_CLASSIFY_TIMEOUT_MS);
    timer.unref?.();
    pending.then(settle, () => settle(null));
  });
}
