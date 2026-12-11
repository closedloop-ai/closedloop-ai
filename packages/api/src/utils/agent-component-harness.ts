import { type AgentComponent, Harness } from "../types/agent-component.ts";

/**
 * FEA-3758 / ISS-14341: a component's `harness` / `harnesses` pair from the
 * harnesses its usage rows ran in, shared by the cloud list and the Desktop
 * local read so both derive it one way.
 *
 * Blank values are ignored. More than one distinct harness is `both`, and
 * `harnesses` then lists them in a stable order. Exactly one is that harness.
 * None falls back to `fallbackHarness`, then `claude`. `harnesses` is omitted
 * (never `null`) unless the row is `both`.
 */
export function resolveUsageHarnessFacets(
  usageHarnesses: Iterable<string | null | undefined>,
  fallbackHarness: string | null | undefined
): Pick<AgentComponent, "harness" | "harnesses"> {
  const distinct = new Set<string>();
  for (const value of usageHarnesses) {
    const trimmed = value?.trim();
    if (trimmed) {
      distinct.add(trimmed);
    }
  }
  if (distinct.size > 1) {
    return {
      harness: Harness.Both,
      harnesses: [...distinct].sort().map(toHarness),
    };
  }
  const [only] = distinct;
  if (only !== undefined) {
    return { harness: toHarness(only) };
  }
  const fallback = fallbackHarness?.trim();
  return { harness: fallback ? toHarness(fallback) : Harness.Claude };
}

/**
 * An unknown stored harness passes through rather than being relabelled
 * (FEA-4028); the union is widened at this boundary.
 */
function toHarness(value: string): Harness {
  return value as Harness;
}
