import type { CategoryCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";

export const FALLBACK_SWEEP_BUDGET_MS = 240_000;

export const SWEEP_BUDGET_CEILING_MS = 240_000;

export type DropBudget = {
  isExhausted: () => boolean;
};

export function getSweepBudgetMs(): number {
  const raw = process.env.PREVIEW_SWEEP_BUDGET_MS;
  if (raw === undefined || raw === "") {
    return FALLBACK_SWEEP_BUDGET_MS;
  }
  const n = Number(raw);
  if (!(Number.isFinite(n) && n > 0)) {
    return FALLBACK_SWEEP_BUDGET_MS;
  }
  return Math.min(n, SWEEP_BUDGET_CEILING_MS);
}

export function createDropBudget(budgetMs: number): DropBudget {
  const deadline = Date.now() + budgetMs;
  return {
    isExhausted: () => Date.now() >= deadline,
  };
}

export function deferDropIfExhausted(
  budget: DropBudget,
  counters: CategoryCounters
): boolean {
  if (!budget.isExhausted()) {
    return false;
  }
  counters.deferredDrops += 1;
  return true;
}
