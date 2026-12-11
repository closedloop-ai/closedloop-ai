import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness, NormalizedSession } from "../types.js";

export const HISTORICAL_PARSE_ENQUEUE_CEILING_FACTOR = 6;

export type BoundedParseOutcome =
  | { timedOut: false; sessions: NormalizedSession[] }
  | { timedOut: true };

export type BoundedParseInvoker = (
  source: string,
  onDispatch: () => void,
  parsePolicy?: ParsePolicy
) => Promise<NormalizedSession[]>;

export function parseSourceBounded(
  invoker: BoundedParseInvoker,
  log: (message: string) => void,
  harness: Harness,
  source: string,
  timeoutMs: number,
  onTimeout?: () => void,
  enqueueCeilingMs: number | null = timeoutMs *
    HISTORICAL_PARSE_ENQUEUE_CEILING_FACTOR
): Promise<BoundedParseOutcome> {
  return new Promise<BoundedParseOutcome>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let ceilingTimer: NodeJS.Timeout | null = null;
    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const clearCeiling = (): void => {
      if (ceilingTimer !== null) {
        clearTimeout(ceilingTimer);
        ceilingTimer = null;
      }
    };
    const clearAllTimers = (): void => {
      clearTimer();
      clearCeiling();
    };
    const resolveTimedOut = (reason: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearAllTimers();
      log(
        `historical parse for ${harness} source ${source} exceeded ${reason} and was dead-lettered this pass; the source is left unmarked to retry on the next launch`
      );
      try {
        onTimeout?.();
      } catch {}
      resolve({ timedOut: true });
    };
    const startDeadline = (): void => {
      if (settled || timer !== null) {
        return;
      }
      clearCeiling();
      timer = setTimeout(
        () => resolveTimedOut(`${timeoutMs}ms after dispatch`),
        timeoutMs
      );
      timer.unref?.();
    };
    const finish = (sessions: NormalizedSession[]): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearAllTimers();
      resolve({ timedOut: false, sessions });
    };
    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearAllTimers();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    if (enqueueCeilingMs !== null) {
      ceilingTimer = setTimeout(
        () =>
          resolveTimedOut(
            `${enqueueCeilingMs}ms enqueue ceiling (never dispatched)`
          ),
        enqueueCeilingMs
      );
      ceilingTimer.unref?.();
    }
    try {
      Promise.resolve(invoker(source, startDeadline)).then(finish, fail);
    } catch (error) {
      fail(error);
    }
  });
}
