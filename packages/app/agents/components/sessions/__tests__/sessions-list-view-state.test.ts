import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "@repo/app/agents/lib/session-filter-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  OWNER_COLUMN_ID,
  SessionSortKey,
} from "../../../lib/session-sort-group";
import type { SessionsListViewState } from "../sessions-list-view-state";
import { useSessionsListView } from "../sessions-list-view-state";

const SEED: SessionsListViewState = {
  sortBy: null,
  sortDir: "asc",
  grouping: EMPTY_TABLE_GROUPING,
  facets: DEFAULT_SESSION_FACET_FILTERS,
  dateRange: DEFAULT_DATE_RANGE,
  visibleColumnIds: new Set(["status"]),
  page: 3,
  scopeUserId: null,
};

function withFacets(
  selection: Partial<SessionFacetFilters>
): SessionFacetFilters {
  return { ...DEFAULT_SESSION_FACET_FILTERS, ...selection };
}

const HOST_VIEW: SessionsListViewState = {
  ...SEED,
  sortBy: "cost",
  facets: withFacets({ statuses: ["Active"] }),
  page: 7,
};

const OWNER_COLUMN_SORT_VIEW: SessionsListViewState = {
  ...SEED,
  sortBy: OWNER_COLUMN_ID,
};

const SERVER_SORT_KEY_VIEW: SessionsListViewState = {
  ...SEED,
  // @ts-expect-error `user` is a SessionSortKey, not a column id.
  sortBy: SessionSortKey.User,
};

describe("useSessionsListView", () => {
  it("distinguishes the Owner column id from its server sort key", () => {
    expect(OWNER_COLUMN_SORT_VIEW.sortBy).toBe("owner");
    expect(SERVER_SORT_KEY_VIEW.sortBy).toBe("user");
    expect(OWNER_COLUMN_SORT_VIEW.sortBy).not.toBe(SERVER_SORT_KEY_VIEW.sortBy);
  });

  it("merges a patch into its own state when uncontrolled", () => {
    const { result } = renderHook(() =>
      useSessionsListView(undefined, () => SEED)
    );

    expect(result.current[0]).toEqual(SEED);

    act(() =>
      result.current[1]({
        facets: withFacets({ statuses: ["Active"] }),
        page: 0,
      })
    );

    expect(result.current[0]).toEqual({
      ...SEED,
      facets: withFacets({ statuses: ["Active"] }),
      page: 0,
    });
  });

  it("reads the controller's value and never consults the seed", () => {
    const onChange = vi.fn();
    const createSeed = vi.fn(() => SEED);
    const { result } = renderHook(() =>
      useSessionsListView({ value: HOST_VIEW, onChange }, createSeed)
    );

    expect(result.current[0]).toEqual(HOST_VIEW);
    expect(result.current[0].page).not.toBe(SEED.page);
  });

  it("commits a multi-axis patch in ONE controlled write", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSessionsListView({ value: HOST_VIEW, onChange }, () => SEED)
    );

    act(() =>
      result.current[1]({
        facets: withFacets({ userIds: ["user-pascoe"] }),
        page: 0,
      })
    );

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({
      ...HOST_VIEW,
      facets: withFacets({ userIds: ["user-pascoe"] }),
      page: 0,
    });
    expect(result.current[0]).toEqual(HOST_VIEW);
  });

  it("composes several controlled writes fired in ONE event", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSessionsListView({ value: HOST_VIEW, onChange }, () => SEED)
    );

    act(() => {
      result.current[1]((current) => ({
        facets: { ...current.facets, statuses: [] },
        page: 0,
      }));
      result.current[1]((current) => ({
        facets: { ...current.facets, userIds: [] },
      }));
    });

    expect(onChange).toHaveBeenLastCalledWith({
      ...HOST_VIEW,
      facets: DEFAULT_SESSION_FACET_FILTERS,
      page: 0,
    });
  });

  it("drops a staged emission once the host commits a new value", () => {
    const onChange = vi.fn();
    const { rerender, result } = renderHook(
      ({ value }: { value: SessionsListViewState }) =>
        useSessionsListView({ value, onChange }, () => SEED),
      { initialProps: { value: HOST_VIEW } }
    );

    act(() => result.current[1]({ facets: DEFAULT_SESSION_FACET_FILTERS }));

    const committed: SessionsListViewState = { ...HOST_VIEW, sortBy: "repo" };
    rerender({ value: committed });
    act(() => result.current[1]({ page: 0 }));

    expect(onChange).toHaveBeenLastCalledWith({ ...committed, page: 0 });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ facets: HOST_VIEW.facets })
    );
  });
});
