import type { SqliteSessionRow } from "./db-row-types.js";
import { publishableStoredCostUsd } from "./stored-cost-usd.js";

export function componentInvocationCountPatch(
  invocationCount: number
): { componentInvocationCount: number } | Record<string, never> {
  return invocationCount > 0
    ? { componentInvocationCount: invocationCount }
    : {};
}

export function authoritativeCostPatch(
  row: Pick<SqliteSessionRow, "id" | "authoritative_cost_usd">,
  log?: (message: string) => void
): { authoritativeCostUsd: number } | Record<string, never> {
  const stored = row.authoritative_cost_usd;
  const costUsd = publishableStoredCostUsd(stored);
  if (costUsd === null) {
    if (stored !== null && stored !== undefined) {
      log?.(
        `sync-source: session ${row.id} holds an authoritative cost this build will not publish (${String(stored)}); OMITTING the field from this payload — the session still syncs, but that figure stays local and no later sync re-offers it`
      );
    }
    return {};
  }
  return { authoritativeCostUsd: costUsd };
}
