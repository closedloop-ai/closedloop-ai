import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AuthAdapterProvider } from "../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../shared/auth/static-auth-adapter";
import { userScopedViewStateKey } from "../../../shared/lib/org-scoped-view-state-key";
import { DEFAULT_BRANCH_FILTERS } from "../../lib/branch-row";
import {
  type BranchViewArrangement,
  branchArrangementsEqual,
  DEFAULT_BRANCH_ARRANGEMENT,
} from "../../lib/branch-saved-views";
import { BranchSortDir, BranchSortKey } from "../../lib/branch-sort-group";
import {
  useBranchSavedViews,
  useBranchSavedViewsStore,
} from "../use-branch-saved-views";
import {
  BranchesMemoryNavigation,
  useComposedBranchView,
} from "./composed-branch-view";

const PERSIST_KEY = "grouping-round-trip";
const SAVED_VIEWS_STORAGE_KEY =
  "branches:saved-views:org_test:user_test:grouping-round-trip:approved";
const GROUPED_BY_OWNER: TableGroupingState = {
  primary: {
    fieldId: "owner",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
  secondary: EMPTY_TABLE_GROUPING.secondary,
};

afterEach(() => {
  localStorage.clear();
});

function wrapper({ children }: { children: ReactNode }) {
  return (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({
        orgId: "org_test",
        userId: "user_test",
      })}
    >
      <BranchesMemoryNavigation>{children}</BranchesMemoryNavigation>
    </AuthAdapterProvider>
  );
}

describe("the live persisted Branches view", () => {
  it("restores ungrouped from a view stored before the axis existed", async () => {
    localStorage.setItem(
      userScopedViewStateKey(
        `branches:saved-view:${PERSIST_KEY}:approved`,
        "user_test"
      ),
      JSON.stringify({
        columnOrder: [],
        columnWidths: {},
        dateRange: "30d",
        hiddenColumns: [],
        sortDir: BranchSortDir.Desc,
        sortKey: BranchSortKey.LastActivity,
      })
    );

    const { result } = renderHook(() => useComposedBranchView(PERSIST_KEY), {
      wrapper,
    });

    await waitFor(() => expect(result.current.view.isViewReady).toBe(true));
    expect(result.current.view.dateRange).toBe("30d");
    expect(result.current.server.grouping).toEqual(EMPTY_TABLE_GROUPING);
  });
});

describe("a named Branches saved view", () => {
  const snapshot = {
    collapsedGroups: {},
    columnOrder: [],
    columnWidths: {},
    pageSize: 25,
    dateRange: "30d" as const,
    filters: { ...DEFAULT_BRANCH_FILTERS },
    grouping: GROUPED_BY_OWNER,
    hiddenColumns: [],
    sortDir: BranchSortDir.Desc,
    sortKey: BranchSortKey.LastActivity,
  };

  it("captures the grouping and applies it back on re-selection", () => {
    const applied: BranchViewArrangement[] = [];
    const { result } = renderHook(
      () =>
        useBranchSavedViews(
          useBranchSavedViewsStore(PERSIST_KEY, true),
          snapshot,
          {
            applyArrangement: (arrangement) =>
              applied.push(arrangement as BranchViewArrangement),
            applyFilters: () => undefined,
          }
        ),
      { wrapper }
    );

    act(() => result.current.onCreateView("Grouped"));
    const id = result.current.views[0].id;
    act(() => result.current.onSelectView(null));
    act(() => result.current.onSelectView(id));

    const stored = JSON.parse(
      localStorage.getItem(SAVED_VIEWS_STORAGE_KEY) ?? "{}"
    );
    expect(stored.views[0].arrangement.grouping).toEqual(GROUPED_BY_OWNER);
    expect(applied.at(-1)?.grouping).toEqual(GROUPED_BY_OWNER);
    expect(applied.at(-2)?.grouping).toEqual(EMPTY_TABLE_GROUPING);
  });

  it.each([
    ["a view stored before the axis existed", {}],
    ["a malformed stored grouping", { grouping: { primary: "author" } }],
  ])("applies an empty grouping for %s", (_case, storedGrouping) => {
    localStorage.setItem(
      SAVED_VIEWS_STORAGE_KEY,
      JSON.stringify({
        activeViewId: "v1",
        views: [
          {
            arrangement: {
              columnOrder: [],
              dateRange: "30d",
              filters: { ...DEFAULT_BRANCH_FILTERS },
              hiddenColumns: [],
              sortDir: BranchSortDir.Desc,
              sortKey: BranchSortKey.LastActivity,
              ...storedGrouping,
            },
            id: "v1",
            name: "Legacy",
          },
        ],
      })
    );
    const applied: BranchViewArrangement[] = [];
    const { result } = renderHook(
      () =>
        useBranchSavedViews(
          useBranchSavedViewsStore(PERSIST_KEY, true),
          snapshot,
          {
            applyArrangement: (arrangement) =>
              applied.push(arrangement as BranchViewArrangement),
            applyFilters: () => undefined,
          }
        ),
      { wrapper }
    );

    expect(result.current.views).toHaveLength(1);
    act(() => result.current.onSelectView(null));
    act(() => result.current.onSelectView("v1"));
    expect(applied.at(-1)?.grouping).toEqual(EMPTY_TABLE_GROUPING);
    expect(result.current.modified).toBe(true);
  });

  it("marks the view modified once the live grouping diverges from it", () => {
    const saved: BranchViewArrangement = {
      ...DEFAULT_BRANCH_ARRANGEMENT,
      grouping: GROUPED_BY_OWNER,
    };

    expect(branchArrangementsEqual(saved, { ...saved })).toBe(true);
    expect(
      branchArrangementsEqual(saved, {
        ...saved,
        grouping: EMPTY_TABLE_GROUPING,
      })
    ).toBe(false);
  });
});
