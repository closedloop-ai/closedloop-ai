import type {
  AgentComponent,
  Harness,
} from "@repo/api/src/types/agent-component";
import { resolveUsageHarnessFacets } from "@repo/api/src/utils/agent-component-harness";

export type HarnessAccumulator = Set<string>;

export function createHarnessAccumulator(): HarnessAccumulator {
  return new Set<string>();
}

export function foldUsageHarness(
  acc: HarnessAccumulator,
  harness: string | null | undefined
): void {
  const value = harness?.trim();
  if (value) {
    acc.add(value);
  }
}

export function resolveComponentHarness(
  usageHarnesses: HarnessAccumulator,
  inventoryHarness: string | null | undefined
): Harness {
  return resolveComponentHarnessFacets(usageHarnesses, inventoryHarness)
    .harness;
}

/**
 * ISS-14341: the `harness` / `harnesses` pair a list row carries, through the
 * derivation the Desktop local read shares. The legacy `?harness=` filter
 * matches on this same pair.
 */
export function resolveComponentHarnessFacets(
  usageHarnesses: HarnessAccumulator,
  inventoryHarness: string | null | undefined
): Pick<AgentComponent, "harness" | "harnesses"> {
  return resolveUsageHarnessFacets(usageHarnesses, inventoryHarness);
}
