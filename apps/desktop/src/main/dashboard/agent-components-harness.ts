import {
  type AgentComponent,
  Harness,
} from "@repo/api/src/types/agent-component";
import { resolveUsageHarnessFacets } from "@repo/api/src/utils/agent-component-harness";

// Coerce a stored `agent_components.harness` / usage-rollup harness string to
// the display `Harness` union. Only a NULL / blank value defaults to `claude`
// (the pre-existing default for a genuinely harness-less row). A non-empty
// stored value passes through as-is — even one outside the display contract's
// {claude,codex,both}, e.g. a `cursor`/`copilot`/`opencode` session harness the
// live collectors persist (FEA-4028, whitlockk review). Coercing those to `claude`
// is exactly the misattribution this fix removes: we never silently relabel a
// real harness. This mirrors the cloud `toHarness`
// (packages/api/src/utils/agent-component-harness.ts), which passes an
// unknown stored harness through for the same reason; the union is widened at
// the boundary exactly as the pre-fix `as Harness` cast did.
export function toHarness(value: string | null): Harness {
  const trimmed = value?.trim();
  return (trimmed ? trimmed : Harness.Claude) as Harness;
}

/**
 * FEA-3205: merge two collapsed harness values the way the SQL CASE does — any
 * two DISTINCT real harnesses (or an already-'both') fold to the contract
 * 'both'; a null side is ignored so a single real harness survives.
 */
export function mergeHarness(
  a: string | null,
  b: string | null
): string | null {
  if (a === null) {
    return b;
  }
  if (b === null) {
    return a;
  }
  if (a === b) {
    return a;
  }
  // Two different non-null harnesses (e.g. claude + codex, or X + 'both').
  return Harness.Both;
}

/**
 * ISS-14341: union two `GROUP_CONCAT(DISTINCT harness)` values, for the JS
 * re-fold of SQL groups that collapse onto one slug.
 */
export function mergeHarnessSet(
  a: string | null | undefined,
  b: string | null | undefined
): string | null {
  const merged = new Set([...splitHarnessSet(a), ...splitHarnessSet(b)]);
  return merged.size === 0 ? null : [...merged].join(",");
}

/**
 * ISS-14341: the `harness` / `harnesses` pair for a usage-derived row, through
 * the derivation the cloud list uses (`resolveUsageHarnessFacets`), so a blank
 * or padded usage harness cannot make a `both` the cloud would not report.
 */
export function usageHarnessFacets(
  harness: string | null,
  harnessSet: string | null | undefined
): Pick<AgentComponent, "harness" | "harnesses"> {
  return resolveUsageHarnessFacets(splitHarnessSet(harnessSet), harness);
}

function splitHarnessSet(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
