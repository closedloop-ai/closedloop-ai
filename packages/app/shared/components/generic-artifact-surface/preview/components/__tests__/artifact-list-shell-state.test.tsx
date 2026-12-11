import { ARTIFACT_IDENTITY_COLUMN_WIDTH_PX } from "@repo/app/shared/lib/column-width";
import { tableGroupCollapsePort } from "@repo/app/shared/lib/table-collapsed-groups";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { TableDatePreset } from "@repo/design-system/components/ui/table-filters";
import {
  swapGroupingLevels,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownRecordKey } from "../../../../../remembered-view/remembered-view-record-key";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import {
  applyGrouping,
  buildGrouping,
} from "../../../../table-toolbar-controls";
import {
  type ArtifactListColumn,
  initialArtifactFilters,
} from "../artifact-list-model";
import { artifactListSandboxView } from "../artifact-list-remembered-view";
import { artifactRouteGrouping } from "../artifact-list-route-state";
import { useArtifactListShellState } from "../artifact-list-shell-state";

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: toastSuccess },
}));

type StateOptions = Parameters<typeof useArtifactListShellState>[0];

function makeColumn(id: string, defaultHidden?: boolean): ArtifactListColumn {
  return {
    id,
    label: id,
    kind: ColumnFieldKind.Text,
    width: { default: 100 },
    defaultHidden,
  };
}

const columns = [
  makeColumn("name"),
  makeColumn("owner"),
  makeColumn("hidden", true),
];

function makeMetric(
  key: string
): StateOptions["summaryMetricDefinitions"][number] {
  return {
    key,
    label: key,
    delta: 0,
    deltaPolarity: MetricPolarity.HigherIsBetter,
    info: { how: "", what: "" },
  };
}

const metricDefinitions = [makeMetric("count"), makeMetric("spend")];

function options(overrides: Partial<StateOptions> = {}): StateOptions {
  return {
    configuredColumns: columns,
    dateDimensionPresent: false,
    defaultGroupBy: "none",
    summaryMetricDefinitions: metricDefinitions,
    ...overrides,
  };
}

function setup(overrides: Partial<StateOptions> = {}) {
  return renderHook(() => useArtifactListShellState(options(overrides)), {
    wrapper: PageUrlNavigation,
  });
}

function seedPreference(field: string, value: unknown) {
  const key = ownRecordKey(`${artifactListSandboxView("none").keyPrefix}ns`);
  const record = JSON.parse(globalThis.localStorage.getItem(key) ?? "{}");
  globalThis.localStorage.setItem(
    key,
    JSON.stringify({ ...record, [field]: value })
  );
}

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
  toastSuccess.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("initial state", () => {
  it("starts with the documented defaults", () => {
    const { result } = setup({ defaultGroupBy: "status" });
    const state = result.current;
    expect(state.groupBy).toBe("status");
    expect(state.sortBy).toBe("name");
    expect(state.sortDir).toBe("asc");
    expect(state.sortActive).toBe(false);
    expect(state.groupOrder).toBe("custom");
    expect(state.secondaryGroupBy).toBe("none");
    expect(state.secondaryGroupOrder).toBe("asc");
    expect(state.showEmptyGroups).toBe(true);
    expect(state.showEmptySubgroups).toBe(true);
    expect(state.layout).toBe("list");
    expect(state.page).toBe(0);
    expect(state.pageSize).toBe(25);
    expect(state.filters).toEqual(initialArtifactFilters);
    expect(state.activeSavedViewId).toBe("default");
    expect([...state.favoriteArtifactIds]).toEqual(["artifact-1"]);
    expect(state.selectedArtifactIds.size).toBe(0);
    expect(state.artifactColumnWidth).toBe(ARTIFACT_IDENTITY_COLUMN_WIDTH_PX);
    expect(state.columnOrder).toEqual(["name", "owner", "hidden"]);
    expect(state.columnWidths).toEqual({});
    expect([...state.visibleMetricKeys]).toEqual(["count", "spend"]);
  });

  it("uses a surface default until the reader saves an explicit width", () => {
    const { result } = setup({ defaultIdentityColumnWidth: 512 });
    expect(result.current.artifactColumnWidth).toBe(512);
    act(() => result.current.setArtifactColumnWidth(321));
    expect(result.current.artifactColumnWidth).toBe(321);
  });

  it("hides defaultHidden columns by default", () => {
    expect([...setup().result.current.visibleColumnIds]).toEqual([
      "name",
      "owner",
    ]);
  });

  it("uses defaultVisibleColumnIds over the column defaults", () => {
    expect([
      ...setup({ defaultVisibleColumnIds: ["hidden"] }).result.current
        .visibleColumnIds,
    ]).toEqual(["hidden"]);
  });

  it("seeds the saved views from the visible columns and metric keys", () => {
    const { savedViews } = setup().result.current;
    expect(savedViews.map((view) => view.id)).toEqual([
      "default",
      "my-active-work",
      "team-review",
      "project-recent",
    ]);
    expect(savedViews[0]?.state.columnIds).toEqual(["name", "owner"]);
    expect(savedViews[0]?.state.metricKeys).toEqual(["count", "spend"]);
  });

  it("seeds saved views with date ranges only when the date dimension is present", () => {
    const absent = setup().result.current.savedViews[2]?.state;
    const present = setup({
      dateDimensionPresent: true,
      defaultDateRange: "7d",
    }).result.current;
    expect(absent?.dateRange).toBeUndefined();
    expect(present.dateDimension.present).toBe(true);
    expect(present.savedViews[0]?.state.dateRange).toBe("30d");
    expect(present.savedViews[2]?.state.dateRange).toBe("90d");
  });

  it("starts the date dimension at defaultDateRange", () => {
    const { dateDimension } = setup({
      dateDimensionPresent: true,
      defaultDateRange: "7d",
    }).result.current;
    expect(dateDimension.present && dateDimension.range).toBe("7d");
  });
});

describe("add-artifact open state", () => {
  it("uses internal state when uncontrolled", () => {
    const { result } = setup();
    expect(result.current.addArtifactOpen).toBe(false);
    act(() => result.current.setAddArtifactOpen(true));
    expect(result.current.addArtifactOpen).toBe(true);
  });

  it("uses the controlled value and routes the setter to the host callback", () => {
    const onAddArtifactOpenChange = vi.fn();
    const { result } = setup({
      controlledAddArtifactOpen: true,
      onAddArtifactOpenChange,
    });
    expect(result.current.addArtifactOpen).toBe(true);
    act(() => result.current.setAddArtifactOpen(false));
    expect(onAddArtifactOpenChange).toHaveBeenCalledWith(false);
    expect(result.current.addArtifactOpen).toBe(true);
  });

  it("honors a controlled false over internal state", () => {
    const { result } = setup({ controlledAddArtifactOpen: false });
    expect(result.current.addArtifactOpen).toBe(false);
  });
});

describe("persisted preferences", () => {
  it("does not write to storage without a persistenceKey", () => {
    const { result } = setup();
    act(() => result.current.setPageSize(50));
    expect(result.current.pageSize).toBe(50);
    expect(globalThis.localStorage.length).toBe(0);
  });

  it("persists under namespaced keys and restores valid values", () => {
    seedPreference("pageSize", 100);
    seedPreference("columnOrder", ["owner", "name"]);
    seedPreference("columnWidths", { name: 200 });
    seedPreference("leadingWidth", 321);
    seedPreference("columns", ["owner"]);
    seedPreference("metrics", ["spend"]);
    const { result } = setup({ persistenceKey: "ns" });
    expect(result.current.pageSize).toBe(100);
    expect(result.current.columnOrder).toEqual(["owner", "name"]);
    expect(result.current.columnWidths).toEqual({ name: 200 });
    expect(result.current.artifactColumnWidth).toBe(321);
    expect([...result.current.visibleColumnIds]).toEqual(["owner"]);
    expect([...result.current.visibleMetricKeys]).toEqual(["spend"]);
  });

  it("falls back to defaults for malformed stored values", () => {
    seedPreference("pageSize", 30);
    seedPreference("columnOrder", ["owner", 1]);
    seedPreference("columns", "owner");
    seedPreference("metrics", [1]);
    seedPreference("savedViews", [{ id: "x" }]);
    const { result } = setup({ persistenceKey: "ns" });
    expect(result.current.pageSize).toBe(25);
    expect(result.current.columnOrder).toEqual(["owner"]);
    expect([...result.current.visibleColumnIds]).toEqual(["name", "owner"]);
    expect([...result.current.visibleMetricKeys]).toEqual(["count", "spend"]);
    expect(result.current.savedViews.map((view) => view.id)).toEqual([
      "default",
      "my-active-work",
      "team-review",
      "project-recent",
    ]);
  });

  it.each([25, 50, 100] as const)("accepts page size %i", (size) => {
    seedPreference("pageSize", size);
    expect(setup({ persistenceKey: "ns" }).result.current.pageSize).toBe(size);
  });

  it("restores a valid stored saved-view list", () => {
    const stored = setup().result.current.savedViews.slice(0, 1);
    seedPreference("savedViews", stored);
    expect(setup({ persistenceKey: "ns" }).result.current.savedViews).toEqual(
      stored
    );
  });

  it("applies functional updates to the preference sets", () => {
    const { result } = setup();
    act(() =>
      result.current.setVisibleColumnIds(
        (previous) => new Set([...previous, "hidden"])
      )
    );
    expect([...result.current.visibleColumnIds]).toEqual([
      "name",
      "owner",
      "hidden",
    ]);
    act(() => result.current.setVisibleMetricKeys(new Set(["spend"])));
    expect([...result.current.visibleMetricKeys]).toEqual(["spend"]);
  });
});

describe("layout and grouping coupling", () => {
  it("switching to board with groupBy none groups by status", () => {
    const { result } = setup();
    act(() => result.current.setArtifactListLayout("board"));
    expect(result.current.layout).toBe("board");
    expect(result.current.groupBy).toBe("status");
  });

  it("switching to board keeps an explicit groupBy", () => {
    const { result } = setup({ defaultGroupBy: "owner" });
    act(() => result.current.setArtifactListLayout("board"));
    expect(result.current.groupBy).toBe("owner");
  });

  it("switching to list leaves groupBy none untouched", () => {
    const { result } = setup();
    act(() => result.current.setArtifactListLayout("list"));
    expect(result.current.layout).toBe("list");
    expect(result.current.groupBy).toBe("none");
  });

  it("clears the secondary grouping when it equals the primary", () => {
    const { result } = setup({ defaultGroupBy: "status" });
    act(() => result.current.setSecondaryGroupBy("owner"));
    expect(result.current.secondaryGroupBy).toBe("owner");
    act(() => result.current.setSecondaryGroupBy("status"));
    expect(result.current.secondaryGroupBy).toBe("none");
  });

  it("clears the secondary grouping when the primary changes to match it", () => {
    const { result } = setup({ defaultGroupBy: "status" });
    act(() => result.current.setSecondaryGroupBy("owner"));
    act(() => result.current.setGroupBy("owner"));
    expect(result.current.secondaryGroupBy).toBe("none");
  });

  it("leaves a none/none pairing alone", () => {
    const { result } = setup();
    expect(result.current.groupBy).toBe("none");
    expect(result.current.secondaryGroupBy).toBe("none");
  });
});

describe("saved views", () => {
  it("ignores an unknown view id", () => {
    const { result } = setup();
    act(() => result.current.setPage(3));
    act(() => result.current.applySavedView("missing"));
    expect(result.current.page).toBe(3);
    expect(result.current.activeSavedViewId).toBe("default");
  });

  it("applies a saved view's state and resets the page", () => {
    const { result } = setup();
    act(() => result.current.setPage(3));
    act(() => result.current.applySavedView("my-active-work"));
    const state = result.current;
    expect(state.activeSavedViewId).toBe("my-active-work");
    expect(state.page).toBe(0);
    expect(state.filters.mineOnly).toBe(true);
    expect(state.sortActive).toBe(true);
    expect(state.sortBy).toBe("updated");
    expect(state.sortDir).toBe("desc");
    expect(state.customFieldFilters).toEqual({});
    expect(state.extensionFilters).toEqual({});
    expect([...state.visibleColumnIds]).toEqual(["name", "owner"]);
  });

  it("applies a project view's grouping", () => {
    const { result } = setup();
    act(() => result.current.applySavedView("project-recent"));
    expect(result.current.groupBy).toBe("status");
    expect(result.current.groupOrder).toBe("custom");
    expect(result.current.layout).toBe("list");
  });

  it("applies the saved date range only when the dimension is present", () => {
    const present = setup({ dateDimensionPresent: true });
    act(() => present.result.current.applySavedView("team-review"));
    const dimension = present.result.current.dateDimension;
    expect(dimension.present && dimension.range).toBe("90d");

    const absent = setup();
    act(() => absent.result.current.applySavedView("team-review"));
    expect(absent.result.current.dateDimension).toEqual({ present: false });
  });

  it("keeps the current range when the saved view carries none", () => {
    const stored = setup({
      dateDimensionPresent: true,
    }).result.current.savedViews.map((view) => ({
      ...view,
      state: { ...view.state, dateRange: undefined },
    }));
    seedPreference("savedViews", stored);
    const { result } = setup({
      persistenceKey: "ns",
      dateDimensionPresent: true,
      defaultDateRange: "7d",
    });
    act(() => result.current.applySavedView("team-review"));
    const dimension = result.current.dateDimension;
    expect(dimension.present && dimension.range).toBe("7d");
  });

  it("saves the current state as a personal view, activates it, and toasts", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-02T03:04:05Z"));
    const { result } = setup({ dateDimensionPresent: true });
    act(() => {
      result.current.setFilters({
        ...initialArtifactFilters,
        updatedPreset: TableDatePreset.Last7d,
      });
      result.current.setGroupBy("owner");
      result.current.setSortActive(true);
      result.current.setSortBy("updated");
      result.current.setSortDir("desc");
    });
    act(() => result.current.saveCurrentView("Mine"));
    const saved = result.current.savedViews.at(-1);
    expect(saved?.id).toBe(`personal-${Date.parse("2026-01-02T03:04:05Z")}`);
    expect(saved?.name).toBe("Mine");
    expect(saved?.scope).toBe("personal");
    expect(saved?.state).toEqual({
      collapsedGroups: {},
      columnIds: ["name", "owner"],
      dateRange: "30d",
      filters: {
        ...initialArtifactFilters,
        updatedPreset: TableDatePreset.Last7d,
      },
      customFieldFilters: {},
      extensionFilters: {},
      groupBy: "owner",
      groupOrder: "custom",
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: true,
      showEmptySubgroups: true,
      layout: "list",
      metricKeys: ["count", "spend"],
      sortActive: true,
      sortBy: "updated",
      sortDir: "desc",
    });
    expect(result.current.savedViews).toHaveLength(5);
    expect(result.current.activeSavedViewId).toBe(saved?.id);
    expect(toastSuccess).toHaveBeenCalledWith("Saved view “Mine”");
  });

  it("omits dateRange from a saved view when the date dimension is absent", () => {
    const { result } = setup();
    act(() => result.current.saveCurrentView("No dates"));
    expect(result.current.savedViews.at(-1)?.state).not.toHaveProperty(
      "dateRange"
    );
  });
});

describe("ISS-13117 saved views remember collapsed groups", () => {
  function saveOwnerView(
    result: ReturnType<typeof setup>["result"],
    name: string,
    collapsed: string[],
    at: string
  ) {
    vi.setSystemTime(new Date(at));
    act(() => result.current.setGroupBy("owner"));
    act(() => result.current.setCollapsedGroups({ "owner|": collapsed }));
    act(() => result.current.saveCurrentView(name));
    return result.current.activeSavedViewId;
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  it("AC-1 AC-6 saves the collapsed bands of the grouping with the view", () => {
    const { result } = setup({ persistenceKey: "ns" });
    saveOwnerView(result, "Owners", ["u1", "u2"], "2026-01-02T03:04:05Z");
    expect(result.current.savedViews.at(-1)?.state.collapsedGroups).toEqual({
      "owner|": ["u1", "u2"],
    });
  });

  it("AC-2 AC-6 restores them after choosing another view and after navigating away", () => {
    const first = setup({ persistenceKey: "ns" });
    const viewId = saveOwnerView(
      first.result,
      "Owners",
      ["u1"],
      "2026-01-02T03:04:05Z"
    );
    act(() => first.result.current.applySavedView("default"));
    expect(first.result.current.groupBy).toBe("none");
    first.unmount();

    const { result } = setup({ persistenceKey: "ns" });
    act(() => result.current.setCollapsedGroups({ "owner|": ["u9"] }));
    act(() => result.current.applySavedView(viewId));
    expect(result.current.groupBy).toBe("owner");
    expect(result.current.collapsedGroups).toEqual({ "owner|": ["u1"] });
  });

  it("AC-3 saving an updated layout stores its bands and leaves the other views alone", () => {
    const { result } = setup({ persistenceKey: "ns" });
    const firstId = saveOwnerView(result, "A", ["u1"], "2026-01-02T03:04:05Z");
    const before = result.current.savedViews.filter(
      (view) => view.id !== firstId
    );
    const secondId = saveOwnerView(
      result,
      "B",
      ["u2", "u3"],
      "2026-01-02T03:04:06Z"
    );
    const byId = (id: string) =>
      result.current.savedViews.find((view) => view.id === id);
    expect(byId(firstId)?.state.collapsedGroups).toEqual({ "owner|": ["u1"] });
    expect(byId(secondId)?.state.collapsedGroups).toEqual({
      "owner|": ["u2", "u3"],
    });
    expect(
      result.current.savedViews.filter(
        (view) => view.id !== firstId && view.id !== secondId
      )
    ).toEqual(before);
    act(() => result.current.applySavedView(firstId));
    expect(result.current.collapsedGroups).toEqual({ "owner|": ["u1"] });
  });

  it("AC-4 switching the grouping axis keeps the Owner bands collapsed", () => {
    const { result } = setup({ persistenceKey: "ns" });
    const viewId = saveOwnerView(result, "A", ["u1"], "2026-01-02T03:04:05Z");
    act(() => result.current.applySavedView("default"));
    act(() => result.current.applySavedView(viewId));
    act(() => result.current.setGroupBy("status"));
    expect(result.current.groupBy).toBe("status");
    expect(result.current.collapsedGroups["status|"]).toBeUndefined();
    expect(result.current.collapsedGroups["owner|"]).toEqual(["u1"]);
  });

  it("AC-4 saves only the view's own grouping axis, and applying it replaces only that axis", () => {
    const { result } = setup({ persistenceKey: "ns" });
    vi.setSystemTime(new Date("2026-01-02T03:04:05Z"));
    act(() => result.current.setGroupBy("owner"));
    act(() =>
      result.current.setCollapsedGroups({
        "owner|": ["u1"],
        "status|": ["done"],
      })
    );
    act(() => result.current.saveCurrentView("Owners"));
    const viewId = result.current.activeSavedViewId;
    expect(result.current.savedViews.at(-1)?.state.collapsedGroups).toEqual({
      "owner|": ["u1"],
    });

    act(() =>
      result.current.setCollapsedGroups({
        "owner|": ["u7"],
        "status|": ["todo"],
      })
    );
    act(() => result.current.applySavedView(viewId));
    expect(result.current.collapsedGroups).toEqual({
      "status|": ["todo"],
      "owner|": ["u1"],
    });
  });

  it("AC-4 opens the view's axis when it was saved with nothing collapsed there, keeping other axes", () => {
    const { result } = setup({ persistenceKey: "ns" });
    vi.setSystemTime(new Date("2026-01-02T03:04:05Z"));
    act(() => result.current.setGroupBy("owner"));
    act(() => result.current.saveCurrentView("Owners open"));
    const viewId = result.current.activeSavedViewId;
    act(() =>
      result.current.setCollapsedGroups({
        "owner|": ["u7"],
        "status|": ["todo"],
      })
    );
    act(() => result.current.applySavedView(viewId));
    expect(result.current.collapsedGroups).toEqual({ "status|": ["todo"] });
  });

  it("AC-5 a built-in view leaves the reader's collapsed bands as they are", () => {
    const { result } = setup({ persistenceKey: "ns" });
    act(() =>
      result.current.setCollapsedGroups({
        "owner|": ["u1"],
        "status|": ["done"],
      })
    );
    act(() => result.current.applySavedView("project-recent"));
    expect(result.current.groupBy).toBe("status");
    expect(result.current.collapsedGroups).toEqual({
      "owner|": ["u1"],
      "status|": ["done"],
    });
  });

  it("AC-5 a view saved before the field leaves the reader's collapsed bands as they are", () => {
    const legacy = setup().result.current.savedViews.map((view) => {
      const { collapsedGroups: _omitted, ...state } = view.state;
      return { ...view, state: { ...state, groupBy: "owner" } };
    });
    seedPreference("savedViews", legacy);
    seedPreference("collapsedGroups", { "owner|": ["u1"] });
    const { result } = setup({ persistenceKey: "ns" });
    expect(result.current.savedViews.map((view) => view.id)).toEqual(
      legacy.map((view) => view.id)
    );
    act(() => result.current.applySavedView("team-review"));
    expect(result.current.groupBy).toBe("owner");
    expect(result.current.collapsedGroups).toEqual({ "owner|": ["u1"] });
  });

  it("AC-5 applies a view naming an owner who no longer exists without collapsing any band on screen", () => {
    const views = setup().result.current.savedViews;
    seedPreference(
      "savedViews",
      views.map((view) =>
        view.id === "team-review"
          ? {
              ...view,
              state: {
                ...view.state,
                groupBy: "owner",
                collapsedGroups: { "owner|": ["gone-owner"] },
              },
            }
          : view
      )
    );
    const { result } = setup({ persistenceKey: "ns" });
    act(() => result.current.applySavedView("team-review"));
    expect(result.current.groupBy).toBe("owner");
    expect(result.current.collapsedGroups).toEqual({
      "owner|": ["gone-owner"],
    });
    const port = tableGroupCollapsePort({
      collapsedGroups: result.current.collapsedGroups,
      grouping: artifactRouteGrouping(
        result.current.groupBy,
        result.current.secondaryGroupBy,
        result.current.groupOrder,
        result.current.secondaryGroupOrder
      ),
      groups: [
        { key: "u1", label: "Ada", items: [] },
        { key: "u2", label: "Bea", items: [] },
      ],
      isCompletePopulation: true,
      onCollapsedGroupsChange: () => undefined,
    });
    expect(port).toBeDefined();
    expect(["u1", "u2"].map((key) => port?.isCollapsed(key))).toEqual([
      false,
      false,
    ]);
  });

  it("AC-5 cleans a malformed field without dropping that view or the others", () => {
    const views = setup().result.current.savedViews;
    seedPreference(
      "savedViews",
      views.map((view, index) => ({
        ...view,
        state: {
          ...view.state,
          collapsedGroups:
            index === 0 ? "corrupt" : { "owner|": ["u1", 5, "u1"], bad: 3 },
        },
      }))
    );
    const { result } = setup({ persistenceKey: "ns" });
    expect(result.current.savedViews).toHaveLength(views.length);
    expect(result.current.savedViews[0]?.state.collapsedGroups).toEqual({});
    expect(result.current.savedViews[1]?.state.collapsedGroups).toEqual({
      "owner|": ["u1"],
    });
  });
});

describe("ISS-13115 Owner as the second grouping level (ruling: Unassigned last too)", () => {
  function menuWrite(
    result: ReturnType<typeof setup>["result"],
    next: (
      shown: ReturnType<typeof buildGrouping>
    ) => ReturnType<typeof buildGrouping>
  ) {
    const shown = buildGrouping(result.current);
    act(() => result.current.setGrouping(next(shown)));
  }

  it("AC-4 Owner newly set as level 2 rests on Custom (A-Z, Unassigned last)", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("status"));
    act(() => result.current.setSecondaryGroupBy("owner"));
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
  });

  it("AC-4 the Group menu's subgroup pick rests Owner on Custom too", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("status"));
    menuWrite(result, (shown) => ({
      ...shown,
      secondary: { ...shown.secondary, fieldId: "owner" },
    }));
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
  });

  it("AC-3 an Ascending the reader then picks on level 2 stays Ascending", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("status"));
    act(() => result.current.setSecondaryGroupBy("owner"));
    menuWrite(result, (shown) => ({
      ...shown,
      secondary: { ...shown.secondary, order: TableGroupOrder.Ascending },
    }));
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("AC-3 swapping from an explicit Owner Ascending at level 1 keeps Ascending at level 2 (Group menu)", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("owner"));
    act(() => result.current.setGroupOrder(TableGroupOrder.Ascending));
    act(() => result.current.setSecondaryGroupBy("status"));
    menuWrite(result, swapGroupingLevels);
    expect(result.current.groupBy).toBe("status");
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("AC-3 swapping from an explicit Owner Ascending at level 1 keeps Ascending at level 2 (level setters)", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("owner"));
    act(() => result.current.setGroupOrder(TableGroupOrder.Ascending));
    act(() => result.current.setSecondaryGroupBy("status"));
    const shown = buildGrouping(result.current);
    act(() => applyGrouping(swapGroupingLevels(shown), result.current));
    expect(result.current.groupBy).toBe("status");
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("AC-4 swapping the levels keeps a resting Owner on Custom in either position", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("owner"));
    act(() => result.current.setSecondaryGroupBy("status"));
    expect(result.current.groupOrder).toBe(TableGroupOrder.Custom);
    menuWrite(result, swapGroupingLevels);
    expect(result.current.groupBy).toBe("status");
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
    menuWrite(result, swapGroupingLevels);
    expect(result.current.groupBy).toBe("owner");
    expect(result.current.groupOrder).toBe(TableGroupOrder.Custom);
  });

  it("AC-3 a stored owner:asc on level 2 (remembered record) keeps today's plain Ascending", () => {
    seedPreference("grouping", {
      primary: {
        fieldId: "status",
        order: TableGroupOrder.Custom,
        showEmptyGroups: true,
      },
      secondary: {
        fieldId: "owner",
        order: TableGroupOrder.Ascending,
        showEmptyGroups: true,
      },
    });
    const { result } = setup({ persistenceKey: "ns" });
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("AC-3 a saved view holding owner:asc on level 2 keeps today's plain Ascending when applied", () => {
    const views = setup().result.current.savedViews;
    seedPreference(
      "savedViews",
      views.map((view) =>
        view.id === "team-review"
          ? {
              ...view,
              state: {
                ...view.state,
                groupBy: "status",
                secondaryGroupBy: "owner",
                secondaryGroupOrder: TableGroupOrder.Ascending,
              },
            }
          : view
      )
    );
    const { result } = setup({ persistenceKey: "ns" });
    act(() => result.current.applySavedView("team-review"));
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });
});

describe("ISS-14681 a level-2 order the reader chose carries over to Owner (ruling: Marisol Ashgrove, 2026-11-29)", () => {
  function pickSecondaryOrder(
    result: ReturnType<typeof setup>["result"],
    order: TableGroupOrder
  ) {
    const shown = buildGrouping(result.current);
    act(() =>
      result.current.setGrouping({
        ...shown,
        secondary: { ...shown.secondary, order },
      })
    );
  }

  function switchSecondaryTo(
    result: ReturnType<typeof setup>["result"],
    fieldId: string
  ) {
    const shown = buildGrouping(result.current);
    act(() =>
      result.current.setGrouping({
        ...shown,
        secondary: { ...shown.secondary, fieldId },
      })
    );
  }

  it("keeps an Ascending the reader picked on level 2 when that level changes to Owner", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("priority"));
    act(() => result.current.setSecondaryGroupBy("status"));
    pickSecondaryOrder(result, TableGroupOrder.Descending);
    pickSecondaryOrder(result, TableGroupOrder.Ascending);
    switchSecondaryTo(result, "owner");
    expect(result.current.secondaryGroupBy).toBe("owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("keeps the pick through the level setters too", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("priority"));
    act(() => result.current.setSecondaryGroupBy("status"));
    act(() =>
      result.current.setSecondaryGroupOrder(TableGroupOrder.Descending)
    );
    act(() => result.current.setSecondaryGroupOrder(TableGroupOrder.Ascending));
    act(() => result.current.setSecondaryGroupBy("owner"));
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Ascending);
  });

  it("still rests Owner on Custom when level 2's Ascending was never picked", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("priority"));
    act(() => result.current.setSecondaryGroupBy("status"));
    switchSecondaryTo(result, "owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
  });

  it("drops the pick once a saved view sets the grouping, even to the same order", () => {
    const views = setup().result.current.savedViews;
    seedPreference(
      "savedViews",
      views.map((view) =>
        view.id === "team-review"
          ? {
              ...view,
              state: {
                ...view.state,
                groupBy: "priority",
                secondaryGroupBy: "status",
                secondaryGroupOrder: TableGroupOrder.Ascending,
              },
            }
          : view
      )
    );
    const { result } = setup({ persistenceKey: "ns" });
    act(() => result.current.setGroupBy("priority"));
    act(() => result.current.setSecondaryGroupBy("status"));
    pickSecondaryOrder(result, TableGroupOrder.Descending);
    pickSecondaryOrder(result, TableGroupOrder.Ascending);
    act(() => result.current.applySavedView("team-review"));
    switchSecondaryTo(result, "owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
  });

  it("forgets the pick once level 2 is removed", () => {
    const { result } = setup();
    act(() => result.current.setGroupBy("priority"));
    act(() => result.current.setSecondaryGroupBy("status"));
    pickSecondaryOrder(result, TableGroupOrder.Descending);
    pickSecondaryOrder(result, TableGroupOrder.Ascending);
    act(() => result.current.setSecondaryGroupBy("none"));
    act(() => result.current.setSecondaryGroupBy("status"));
    switchSecondaryTo(result, "owner");
    expect(result.current.secondaryGroupOrder).toBe(TableGroupOrder.Custom);
  });
});

describe("selection dismissal", () => {
  function selectAndRender() {
    const rendered = setup();
    act(() => {
      rendered.result.current.setSelectedArtifactIds(new Set(["a"]));
      rendered.result.current.selectionAnchorId.current = "a";
    });
    return rendered;
  }

  function pointerDown(target: Element, init: PointerEventInit = {}) {
    act(() => {
      target.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, ...init })
      );
    });
  }

  it("clears the selection and anchor on an ordinary primary pointerdown", () => {
    const { result } = selectAndRender();
    pointerDown(globalThis.document.body);
    expect(result.current.selectedArtifactIds.size).toBe(0);
    expect(result.current.selectionAnchorId.current).toBeNull();
  });

  it("keeps the selection for a non-primary button", () => {
    const { result } = selectAndRender();
    pointerDown(globalThis.document.body, { button: 2 });
    expect([...result.current.selectedArtifactIds]).toEqual(["a"]);
    expect(result.current.selectionAnchorId.current).toBe("a");
  });

  it("keeps the selection for a preserved target or a modifier gesture", () => {
    const { result } = selectAndRender();
    const preserved = globalThis.document.createElement("div");
    preserved.setAttribute("data-preserve-artifact-selection", "");
    globalThis.document.body.append(preserved);
    pointerDown(preserved);
    pointerDown(globalThis.document.body, { shiftKey: true });
    expect([...result.current.selectedArtifactIds]).toEqual(["a"]);
    preserved.remove();
  });

  it("stops listening once the selection is gone", () => {
    const removeSpy = vi.spyOn(globalThis.document, "removeEventListener");
    const { result } = selectAndRender();
    pointerDown(globalThis.document.body);
    expect(result.current.selectedArtifactIds.size).toBe(0);
    expect(removeSpy).toHaveBeenCalledWith(
      "pointerdown",
      expect.any(Function),
      true
    );
    removeSpy.mockRestore();
  });

  it("registers no listener while nothing is selected", () => {
    const addSpy = vi.spyOn(globalThis.document, "addEventListener");
    setup();
    expect(
      addSpy.mock.calls.filter(([type]) => type === "pointerdown")
    ).toHaveLength(0);
    addSpy.mockRestore();
  });
});
