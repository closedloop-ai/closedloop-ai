import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { DB_POOL_MAX_DATABASE_URL_DEFAULT } from "@repo/database/pool-config";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";

export const DB_FANOUT_MAX_CONCURRENCY = Math.floor(
  DB_POOL_MAX_DATABASE_URL_DEFAULT / 2
);

export function createDbFanoutLimiter(): LimitFunction {
  return pLimit(DB_FANOUT_MAX_CONCURRENCY);
}

/**
 * Map `items` through `fn` with pooled-DB-safe bounded concurrency.
 *
 * Order-preserving: results line up with `items`, so callers may index into or
 * `.flat()` the result exactly as with `Promise.all`.
 *
 * Errors are fail-fast, matching `Promise.all`. This deliberately does not
 * swallow them: sites that want per-element tolerance keep their own try/catch
 * inside `fn`, where the intent is visible.
 *
 * @param limiter Pass a shared limiter (from `createDbFanoutLimiter`) to share
 *   one concurrency budget with a concurrent sibling fan-out. Omit for the
 *   common case of a lone fan-out.
 */
export async function mapWithDbConcurrency<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R>,
  limiter: LimitFunction = createDbFanoutLimiter()
): Promise<R[]> {
  return await withDbAcquisitionBudget(
    async () =>
      await Promise.all(
        items.map((item, index) => limiter(() => fn(item, index)))
      ),
    createDbAcquisitionBudget()
  );
}
