import { Prisma, withDb } from "@repo/database";
import {
  drainStoredValues,
  type StoredValueDrainSummary,
} from "@/app/stored-values/drain";
import { registeredStoredValueKeys } from "@/app/stored-values/registry";

export async function drainUntilQuiescent(
  options: { maxPasses?: number } = {}
): Promise<StoredValueDrainSummary[]> {
  const passes: StoredValueDrainSummary[] = [];
  for (let pass = 0; pass < (options.maxPasses ?? MAX_PASSES); pass++) {
    if (await isQuiescent()) {
      return passes;
    }
    passes.push(
      await drainStoredValues({
        budgetMs: PASS_BUDGET_MS,
      })
    );
  }
  throw new Error(
    `stored values did not settle in ${passes.length} drain passes`
  );
}

export async function isQuiescent(): Promise<boolean> {
  const [row] = await withDb((db) =>
    db.$queryRaw<{ quiet: boolean }[]>(Prisma.sql`
      SELECT NOT EXISTS (
        SELECT 1 FROM stored_value_marks
        WHERE value_key = ANY (${registeredStoredValueKeys()}::text[])
      ) AND NOT EXISTS (
        SELECT 1 FROM stored_value_queue
        WHERE parked_at IS NULL AND next_attempt_at <= now()
      ) AS quiet
    `)
  );
  return row?.quiet === true;
}

const MAX_PASSES = 20;
const PASS_BUDGET_MS = 60_000;
