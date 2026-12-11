import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useMyTasksViewStateKeys } from "../my-tasks-view-state-keys";

vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (baseKey: string) => `ns::${baseKey}`,
}));

describe("useMyTasksViewStateKeys (ISS-9726)", () => {
  it("namespaces every persisted My Tasks key", () => {
    const { result } = renderHook(() => useMyTasksViewStateKeys());

    expect(result.current).toEqual({
      columnVisibility: "ns::table:columns:my-tasks",
      columnOrder: "ns::table:column-order:my-tasks",
      scroll: "ns::table:scroll:my-tasks",
      expansion: "ns::my-tasks-artifacts",
    });
  });

  it("resolves one key per persisted value, with no two sharing a namespace slot", () => {
    const { result } = renderHook(() => useMyTasksViewStateKeys());

    const keys = Object.values(result.current);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
