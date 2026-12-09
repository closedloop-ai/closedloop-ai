import { useEffect, useState } from "react";
import type { LoadingStallPhase } from "../lib/loading-stall-phase";

export type LoadingStallThresholds = {
  softMs: number;
  hardMs: number;
};

export const LIST_LOADING_STALL_THRESHOLDS: LoadingStallThresholds = {
  softMs: 10_000,
  hardMs: 30_000,
};

export function useLoadingStall(
  active: boolean,
  { softMs, hardMs }: LoadingStallThresholds,
  resetToken?: number
): LoadingStallPhase {
  const [phase, setPhase] = useState<LoadingStallPhase>("none");

  // biome-ignore lint/correctness/useExhaustiveDependencies: resetToken is an intentional restart trigger (a Retry bumps it), not a value read inside the effect.
  useEffect(() => {
    if (!active) {
      setPhase("none");
      return;
    }
    setPhase("none");
    const softTimer = globalThis.setTimeout(() => setPhase("soft"), softMs);
    const hardTimer = globalThis.setTimeout(() => setPhase("hard"), hardMs);
    return () => {
      globalThis.clearTimeout(softTimer);
      globalThis.clearTimeout(hardTimer);
    };
  }, [active, softMs, hardMs, resetToken]);

  return phase;
}
