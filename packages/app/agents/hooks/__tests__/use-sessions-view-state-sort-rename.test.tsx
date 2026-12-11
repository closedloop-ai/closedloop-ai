import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionSortDir, SessionSortKey } from "../../lib/session-sort-group";
import { useSessionsViewState } from "../use-sessions-view-state";

const { LEGACY_RENAME_PREFIX } = vi.hoisted(() => ({
  LEGACY_RENAME_PREFIX: "legacy:",
}));

vi.mock("../../lib/sessions-table-columns", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/sessions-table-columns")>();
  return {
    ...actual,
    normalizeSessionColumnId: (columnId: string): string =>
      columnId.startsWith(LEGACY_RENAME_PREFIX)
        ? columnId.slice(LEGACY_RENAME_PREFIX.length)
        : actual.normalizeSessionColumnId(columnId),
  };
});

const LEGACY_COST_SORT_ID = `${LEGACY_RENAME_PREFIX}${SessionSortKey.Cost}`;

afterEach(() => {
  localStorage.clear();
});

describe("ISS-9447 M3: a renamed SORTABLE column id in a stored view", () => {
  it("resolves the primary sort key instead of discarding the whole saved view", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:renamed-primary",
      JSON.stringify({
        hiddenColumns: ["repo"],
        sortDir: SessionSortDir.Asc,
        sortKey: LEGACY_COST_SORT_ID,
      })
    );

    const { result } = renderHook(() =>
      useSessionsViewState("sessions:renamed-primary")
    );

    expect(result.current.sortKey).toBe(SessionSortKey.Cost);
    expect(result.current.sortDir).toBe(SessionSortDir.Asc);
    expect(result.current.visibleColumns.has("repo")).toBe(false);
  });

  it("resolves the field id of a stored SECONDARY sort rule", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:renamed-secondary",
      JSON.stringify({
        hiddenColumns: [],
        secondarySorts: [
          { direction: SessionSortDir.Asc, fieldId: LEGACY_COST_SORT_ID },
          { direction: SessionSortDir.Desc, fieldId: SessionSortKey.Duration },
        ],
        sortDir: SessionSortDir.Desc,
        sortKey: null,
      })
    );

    const { result } = renderHook(() =>
      useSessionsViewState("sessions:renamed-secondary")
    );

    expect(result.current.secondarySorts).toEqual([
      { direction: SessionSortDir.Asc, fieldId: SessionSortKey.Cost },
      { direction: SessionSortDir.Desc, fieldId: SessionSortKey.Duration },
    ]);
  });

  it("costs a reader only the rule list when a field id resolves to nothing this build sorts by", () => {
    localStorage.setItem(
      "sessions:saved-view:sessions:unresolvable-secondary",
      JSON.stringify({
        hiddenColumns: ["repo"],
        secondarySorts: [
          { direction: SessionSortDir.Asc, fieldId: "a-column-nobody-ships" },
        ],
        sortDir: SessionSortDir.Asc,
        sortKey: SessionSortKey.Duration,
      })
    );

    const { result } = renderHook(() =>
      useSessionsViewState("sessions:unresolvable-secondary")
    );

    expect(result.current.secondarySorts).toEqual([]);
    expect(result.current.sortKey).toBe(SessionSortKey.Duration);
    expect(result.current.visibleColumns.has("repo")).toBe(false);
  });
});
