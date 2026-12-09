import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const GATE = vi.hoisted(() => ({ open: false }));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => GATE.open,
  useFeatureFlagEnabledOptional: () => GATE.open,
}));

import { usePriorityOptions } from "../use-priority-options";

const URGENT_FIRST = ["URGENT", "HIGH", "MEDIUM", "LOW"];
const _LOWEST_FIRST = ["LOW", "MEDIUM", "HIGH", "URGENT"];

describe("usePriorityOptions", () => {
  beforeEach(() => {
    GATE.open = false;
  });

  it("offers the semantic rank once the gate is open", () => {
    GATE.open = true;

    expect([...renderHook(() => usePriorityOptions()).result.current]).toEqual(
      URGENT_FIRST
    );
  });

  it("offers the same values either way, so no option is gained or lost", () => {
    const closed = [...renderHook(() => usePriorityOptions()).result.current];
    GATE.open = true;
    const open = [...renderHook(() => usePriorityOptions()).result.current];

    expect(open.slice().sort()).toEqual(closed.slice().sort());
    expect(open).toEqual(closed);
  });
});
