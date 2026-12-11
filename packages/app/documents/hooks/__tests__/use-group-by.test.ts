import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { useGroupBy } from "../use-group-by";

const STORAGE_KEY = "test:group-by";

describe("useGroupBy", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("defaults to 'none' when nothing is stored", () => {
    const { result } = renderHook(() => useGroupBy(STORAGE_KEY));
    expect(result.current.groupBy).toBe(GroupByMode.None);
  });

  test("returns the stored valid mode", () => {
    storeGroupBy(GroupByMode.Priority);
    const { result } = renderHook(() => useGroupBy(STORAGE_KEY));
    expect(result.current.groupBy).toBe(GroupByMode.Priority);
  });

  test("falls back to None for unrecognized stored values", () => {
    storeGroupBy("bogus");
    const { result } = renderHook(() => useGroupBy(STORAGE_KEY));
    expect(result.current.groupBy).toBe(GroupByMode.None);
  });

  test("remembers the selected mode in its record", () => {
    const { result } = renderHook(() => useGroupBy(STORAGE_KEY));

    act(() => {
      result.current.setGroupBy(GroupByMode.Assignee);
    });

    expect(result.current.groupBy).toBe(GroupByMode.Assignee);
    expect(
      JSON.parse(localStorage.getItem(ownRecordKey(STORAGE_KEY)) ?? "{}")
    ).toEqual({ groupBy: GroupByMode.Assignee });
  });

  test("Reset view returns the grouping to none", () => {
    storeGroupBy(GroupByMode.Priority);
    const { result } = renderHook(() => useGroupBy(STORAGE_KEY));

    act(() => {
      result.current.resetGroupBy();
    });

    expect(result.current.groupBy).toBe(GroupByMode.None);
  });
});

function storeGroupBy(groupBy: string) {
  localStorage.setItem(ownRecordKey(STORAGE_KEY), JSON.stringify({ groupBy }));
}
