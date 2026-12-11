"use client";

import { COMPUTE_TARGETS_QUERY_OPTIONS } from "../../compute/hooks/compute-target-query-options";
import { useComputeTargets } from "../../compute/hooks/use-compute-targets";

export function useDesktopAppRunning(enabled: boolean): boolean {
  return useDesktopAppPresence(enabled).running;
}

/**
 * {@link useDesktopAppRunning} with whether the first read is still arriving.
 *
 * One caller lets a `running` answer withdraw an option: the web workspace menu
 * hides "Download desktop app" while the reader's own Desktop is online
 * (ISS-15004, operator instruction, Saffi Hingorani 2026-12-02), which
 * outranks the add-only rule above for that entry.
 */
export function useDesktopAppPresence(enabled: boolean): {
  loading: boolean;
  running: boolean;
} {
  const { data: computeTargets, isLoading } = useComputeTargets({
    ...COMPUTE_TARGETS_QUERY_OPTIONS,
    enabled,
  });

  return {
    loading: enabled && isLoading,
    running:
      enabled &&
      (computeTargets?.some((target) => !target.ownerName && target.isOnline) ??
        false),
  };
}
