import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  COMPUTE_TARGETS_POLL_INTERVAL_MS,
  COMPUTE_TARGETS_QUERY_OPTIONS,
} from "../../../compute/hooks/compute-target-query-options";
import { useDesktopAppRunning } from "../use-desktop-presence";

type ComputeTargetsOptions = {
  enabled?: boolean;
  staleTime?: number;
  refetchInterval?: (query: { state: { status: string } }) => number | false;
};

const useComputeTargetsMock = vi.hoisted(() =>
  vi.fn((_options: ComputeTargetsOptions) => ({ data: undefined }))
);

vi.mock("../../../compute/hooks/use-compute-targets", () => ({
  useComputeTargets: useComputeTargetsMock,
}));

describe("useDesktopAppRunning", () => {
  it("reads compute targets with the shared poll options", () => {
    renderHook(() => useDesktopAppRunning(true));

    const options = useComputeTargetsMock.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      enabled: true,
      staleTime: COMPUTE_TARGETS_QUERY_OPTIONS.staleTime,
      refetchInterval: COMPUTE_TARGETS_QUERY_OPTIONS.refetchInterval,
    });
    expect(options?.refetchInterval?.({ state: { status: "success" } })).toBe(
      COMPUTE_TARGETS_POLL_INTERVAL_MS
    );
  });
});
