// @vitest-environment jsdom

import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ownRecordKey } from "../../../../../remembered-view/remembered-view-record-key";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import type { ArtifactListColumn } from "../artifact-list-model";
import { artifactListSandboxView } from "../artifact-list-remembered-view";
import { useArtifactListShellState } from "../artifact-list-shell-state";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { success: vi.fn() },
}));

type StateOptions = Parameters<typeof useArtifactListShellState>[0];

const RETIRED = "retired-type";
const ORG_A = "org-a:documents-index:prototype";
const ORG_B = "org-b:documents-index:prototype";

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
});

describe("remembered date window", () => {
  it("opens a first visit on the surface's default", () => {
    expect(range(setup({ persistenceKey: ORG_A }).result.current)).toBe("7d");
  });

  it("restores the last chosen window on return", () => {
    const first = setup({ persistenceKey: ORG_A });
    act(() => setRange(first.result.current, "90d"));
    first.unmount();
    globalThis.window.history.replaceState({}, "", "/");

    expect(range(setup({ persistenceKey: ORG_A }).result.current)).toBe("90d");
  });

  it("keeps each organization's window apart", () => {
    const first = setup({ persistenceKey: ORG_A });
    act(() => setRange(first.result.current, "90d"));
    first.unmount();
    globalThis.window.history.replaceState({}, "", "/");

    expect(range(setup({ persistenceKey: ORG_B }).result.current)).toBe("7d");
  });

  it("lets a linked window win over the remembered one, and names it in the URL", () => {
    const first = setup({ persistenceKey: ORG_A });
    act(() => setRange(first.result.current, "90d"));
    first.unmount();
    globalThis.window.history.replaceState({}, "", "/");
    globalThis.window.history.replaceState({}, "", "/documents?range=30d");

    expect(range(setup({ persistenceKey: ORG_A }).result.current)).toBe("30d");
    expect(
      new URLSearchParams(globalThis.window.location.search).get("range")
    ).toBe("30d");
  });

  it("applies a linked window for the visit without remembering it", () => {
    const first = setup({ persistenceKey: ORG_A });
    act(() => setRange(first.result.current, "90d"));
    first.unmount();
    globalThis.window.history.replaceState({}, "", "/documents?range=30d");
    const linked = setup({ persistenceKey: ORG_A });
    expect(range(linked.result.current)).toBe("30d");
    linked.unmount();
    globalThis.window.history.replaceState({}, "", "/");

    expect(range(setup({ persistenceKey: ORG_A }).result.current)).toBe("90d");
  });

  it("puts the surface's own first window in a shareable URL", () => {
    setup({ persistenceKey: ORG_A });
    expect(
      new URLSearchParams(globalThis.window.location.search).get("range")
    ).toBe("7d");
  });

  it("AC-PR-05 shares a 7d selection with a reader who remembered 30d", () => {
    setup({ persistenceKey: ORG_A });
    const sharedUrl = globalThis.window.location.search;
    store(ORG_B, "dateRange", "30d");
    globalThis.window.history.replaceState({}, "", `/documents${sharedUrl}`);
    expect(range(setup({ persistenceKey: ORG_B }).result.current)).toBe("7d");
  });

  it("ignores a stored value that is not a window", () => {
    store(ORG_A, "dateRange", "14d");

    expect(range(setup({ persistenceKey: ORG_A }).result.current)).toBe("7d");
  });

  it("seeds the Default saved view with the surface's own first window", () => {
    expect(
      setup({ persistenceKey: ORG_A }).result.current.savedViews[0]?.state
        .dateRange
    ).toBe("7d");
  });
});

describe("hide-completed default", () => {
  it("starts on with the table quick filters, and off where the list says so", () => {
    const on = setup({
      persistenceKey: "hide-default-on",
      tableQuickFilters: true,
    });
    expect(on.result.current.filters.hideCompleted).toBe(true);
    on.unmount();
    globalThis.window.history.replaceState({}, "", "/");
    const off = setup({
      hideCompletedByDefault: false,
      persistenceKey: "hide-default-off",
      tableQuickFilters: true,
    });
    expect(off.result.current.filters.hideCompleted).toBe(false);
    act(() =>
      off.result.current.setFilters({
        ...off.result.current.filters,
        hideCompleted: true,
      })
    );
    expect(off.result.current.filters.hideCompleted).toBe(true);
  });

  it("still applies a linked hide-completed on a list that starts it off", () => {
    globalThis.window.history.replaceState(
      {},
      "",
      "/documents?hideCompleted=true"
    );
    expect(
      setup({
        hideCompletedByDefault: false,
        persistenceKey: "hide-default-linked",
        tableQuickFilters: true,
      }).result.current.filters.hideCompleted
    ).toBe(true);
    globalThis.window.history.replaceState({}, "", "/");
  });
});

describe("linked hide-completed", () => {
  it("applies for the visit and leaves the reader's own choice stored", () => {
    const first = setup({ persistenceKey: ORG_A, tableQuickFilters: true });
    act(() =>
      first.result.current.setFilters({
        ...first.result.current.filters,
        hideCompleted: false,
      })
    );
    first.unmount();
    globalThis.window.history.replaceState(
      {},
      "",
      "/documents?hideCompleted=true"
    );

    const linked = setup({ persistenceKey: ORG_A, tableQuickFilters: true });
    expect(linked.result.current.filters.hideCompleted).toBe(true);
    linked.unmount();
    globalThis.window.history.replaceState({}, "", "/");

    expect(
      setup({ persistenceKey: ORG_A, tableQuickFilters: true }).result.current
        .filters.hideCompleted
    ).toBe(false);
  });
});

describe("retired columns", () => {
  it("drops a linked retired column, grouping, sort and filter", () => {
    globalThis.window.history.replaceState(
      {},
      "",
      `/documents?columns=name,${RETIRED}&group=${RETIRED}&subgroup=${RETIRED}&sort=${RETIRED}&direction=desc&extensionFilters=${encodeURIComponent(
        JSON.stringify({
          [RETIRED]: { selectedValues: ["PRD"] },
          kept: { selectedValues: ["x"] },
        })
      )}`
    );
    const state = setup({ retiredColumnIds: [RETIRED] }).result.current;

    expect([...state.visibleColumnIds]).toEqual(["name"]);
    expect(state.groupBy).toBe("none");
    expect(state.secondaryGroupBy).toBe("none");
    expect(state.sortActive).toBe(false);
    expect(state.extensionFilters).toEqual({
      kept: { selectedValues: ["x"] },
    });
    const url = new URLSearchParams(globalThis.window.location.search);
    expect(url.get("group")).toBeNull();
    expect(url.get("sort")).toBe(RETIRED);
    expect(url.get("columns")).not.toContain(RETIRED);
  });

  it("drops Owner as a linked subgroup when the retired Type primary disappears", () => {
    globalThis.window.history.replaceState(
      {},
      "",
      `/documents?group=${RETIRED}&subgroup=owner`
    );
    const state = setup({ retiredColumnIds: [RETIRED] }).result.current;

    expect(state.groupBy).toBe("none");
    expect(state.secondaryGroupBy).toBe("none");
    expect(
      new URLSearchParams(globalThis.window.location.search).get("subgroup")
    ).toBeNull();
  });

  it("drops a retired column a stored preference and a saved view still name", () => {
    const first = setup({ persistenceKey: ORG_A });
    const seeded = first.result.current;
    const [view] = seeded.savedViews;
    if (!view) {
      throw new Error("expected a seeded saved view");
    }
    first.unmount();
    globalThis.localStorage.clear();
    globalThis.window.history.replaceState({}, "", "/");
    store(ORG_A, "columns", ["name", RETIRED]);
    store(ORG_A, "savedViews", [
      ...seeded.savedViews,
      {
        ...view,
        id: "personal-old",
        state: {
          ...view.state,
          groupBy: RETIRED,
          secondaryGroupBy: "owner",
          sortActive: true,
          sortBy: RETIRED,
          extensionFilters: { [RETIRED]: { selectedValues: ["PRD"] } },
        },
      },
    ]);
    const { result } = setup({
      persistenceKey: ORG_A,
      retiredColumnIds: [RETIRED],
    });
    expect([...result.current.visibleColumnIds]).toEqual(["name"]);

    act(() => result.current.applySavedView("personal-old"));

    expect(result.current.groupBy).toBe("none");
    expect(result.current.secondaryGroupBy).toBe("none");
    expect(result.current.sortActive).toBe(false);
    expect(result.current.extensionFilters).toEqual({});
  });

  it("falls a retired board grouping back to the status lanes", () => {
    globalThis.window.history.replaceState(
      {},
      "",
      `/documents?layout=board&group=${RETIRED}`
    );
    const state = setup({ retiredColumnIds: [RETIRED] }).result.current;

    expect(state.layout).toBe("board");
    expect(state.groupBy).toBe("status");
  });
});

function setup(overrides: Partial<StateOptions> = {}) {
  return renderHook(
    () =>
      useArtifactListShellState({
        configuredColumns: COLUMNS,
        dateDimensionPresent: true,
        defaultDateRange: "7d",
        namesFirstWindow: true,
        defaultGroupBy: "none",
        summaryMetricDefinitions: METRICS,
        ...overrides,
      }),
    { wrapper: PageUrlNavigation }
  );
}

function store(persistenceKey: string, field: string, value: unknown) {
  const key = ownRecordKey(
    `${artifactListSandboxView("none").keyPrefix}${persistenceKey}`
  );
  const record = JSON.parse(globalThis.localStorage.getItem(key) ?? "{}");
  globalThis.localStorage.setItem(
    key,
    JSON.stringify({ ...record, [field]: value })
  );
}

function range(state: ReturnType<typeof useArtifactListShellState>) {
  return state.dateDimension.present ? state.dateDimension.range : null;
}

function setRange(
  state: ReturnType<typeof useArtifactListShellState>,
  next: string
) {
  if (!state.dateDimension.present) {
    throw new Error("expected a date dimension");
  }
  state.dateDimension.setRange(next);
}

function column(id: string): ArtifactListColumn {
  return {
    id,
    label: id,
    kind: ColumnFieldKind.Text,
    width: { default: 100 },
  };
}

const COLUMNS = [column("name"), column("kept"), column(RETIRED)];
const METRICS: StateOptions["summaryMetricDefinitions"] = [
  {
    key: "count",
    label: "count",
    delta: 0,
    deltaPolarity: MetricPolarity.HigherIsBetter,
    info: { how: "", what: "" },
  },
];
