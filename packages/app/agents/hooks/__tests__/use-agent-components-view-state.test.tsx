import {
  AgentComponentGroupBy,
  AgentComponentSortDir,
  AgentComponentSortKey,
  AgentMetricMode,
} from "@repo/api/src/types/agent-component";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import {
  AGENT_COMPONENT_TOGGLEABLE_COLUMNS,
  useAgentComponentsViewState,
} from "../use-agent-components-view-state";

afterEach(() => {
  localStorage.clear();
});

describe("useAgentComponentsViewState", () => {
  it("defaults to Invocations sort descending, None group-by, LOC/$ metric", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations);
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
    expect(result.current.groupBy).toBe(AgentComponentGroupBy.None);
    expect(result.current.metricMode).toBe(AgentMetricMode.LocPerDollar);
  });

  it("all toggleable columns are visible by default", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    for (const col of AGENT_COMPONENT_TOGGLEABLE_COLUMNS) {
      expect(result.current.visibleColumns.has(col.id)).toBe(true);
    }
  });

  it("toggles a column on/off", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    expect(result.current.visibleColumns.has("type")).toBe(true);
    act(() => result.current.toggleColumn("type"));
    expect(result.current.visibleColumns.has("type")).toBe(false);
    act(() => result.current.toggleColumn("type"));
    expect(result.current.visibleColumns.has("type")).toBe(true);
  });

  it("sets sort key without changing direction when dir is omitted", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    act(() => result.current.setSort(AgentComponentSortKey.Invocations));
    expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations);
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("sets sort key and direction together", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    act(() =>
      result.current.setSort(
        AgentComponentSortKey.Sessions,
        AgentComponentSortDir.Desc
      )
    );
    expect(result.current.sortKey).toBe(AgentComponentSortKey.Sessions);
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("toggles sort direction between asc and desc", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Asc);
    act(() => result.current.toggleSortDir());
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("updates groupBy", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    act(() => result.current.setGroupBy(AgentComponentGroupBy.Type));
    expect(result.current.groupBy).toBe(AgentComponentGroupBy.Type);
  });

  it("updates metricMode", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    act(() => result.current.setMetricMode(AgentMetricMode.ValueIndex));
    expect(result.current.metricMode).toBe(AgentMetricMode.ValueIndex);
  });

  it.each([["kloc-per-dollar"], ["dollar-per-kloc"]])(
    "migrates a persisted %s metricMode to LOC/$ and keeps the rest of the view",
    (legacyMode) => {
      localStorage.setItem(
        "agents:saved-view:agents:legacy",
        JSON.stringify({
          sortKey: AgentComponentSortKey.Source,
          sortDir: AgentComponentSortDir.Desc,
          groupBy: AgentComponentGroupBy.Harness,
          metricMode: legacyMode,
          hiddenColumns: ["harness"],
          columnOrder: ["metric", "type"],
        })
      );

      const { result } = renderHook(() =>
        useAgentComponentsViewState("agents:legacy")
      );

      expect(result.current.metricMode).toBe(AgentMetricMode.LocPerDollar);
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Source);
      expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
      expect(result.current.groupBy).toBe(AgentComponentGroupBy.Harness);
      expect(result.current.visibleColumns.has("harness")).toBe(false);
      expect(result.current.columnOrder).toEqual(["metric", "type"]);
    }
  );

  it("persists and restores view state via localStorage persistKey", () => {
    const persistKey = "agents:web";
    const first = renderHook(() => useAgentComponentsViewState(persistKey));
    act(() => {
      first.result.current.setSort(
        AgentComponentSortKey.Source,
        AgentComponentSortDir.Desc
      );
      first.result.current.setGroupBy(AgentComponentGroupBy.Collaborators);
      first.result.current.setMetricMode(AgentMetricMode.ValueIndex);
      first.result.current.toggleColumn("harness");
      first.result.current.setColumnOrder(["metric", "type"]);
    });

    const second = renderHook(() => useAgentComponentsViewState(persistKey));
    expect(second.result.current.sortKey).toBe(AgentComponentSortKey.Source);
    expect(second.result.current.sortDir).toBe(AgentComponentSortDir.Desc);
    expect(second.result.current.groupBy).toBe(
      AgentComponentGroupBy.Collaborators
    );
    expect(second.result.current.metricMode).toBe(AgentMetricMode.ValueIndex);
    expect(second.result.current.visibleColumns.has("harness")).toBe(false);
    expect(second.result.current.columnOrder).toEqual(["metric", "type"]);
  });

  it("restores the stored rows-per-page choice", () => {
    const persistKey = "agents:page-size";
    const wrapper = ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
        })}
      >
        {children}
      </FeatureFlagAdapterProvider>
    );
    const first = renderHook(() => useAgentComponentsViewState(persistKey), {
      wrapper,
    });
    expect(first.result.current.pageSize).toBe(AGENTS_PAGE_SIZE);
    act(() => first.result.current.setPageSize(100));
    first.unmount();

    const second = renderHook(() => useAgentComponentsViewState(persistKey), {
      wrapper,
    });
    expect(second.result.current.pageSize).toBe(100);
  });

  it("restores without a persistKey — no localStorage access", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations);
    expect(localStorage.length).toBe(0);
  });

  it("ignores unknown column ids in persisted hiddenColumns", () => {
    localStorage.setItem(
      "agents:saved-view:agents:test",
      JSON.stringify({
        sortKey: AgentComponentSortKey.Name,
        sortDir: AgentComponentSortDir.Asc,
        groupBy: AgentComponentGroupBy.None,
        metricMode: AgentMetricMode.LocPerDollar,
        hiddenColumns: ["future-col", "type"],
      })
    );

    const { result } = renderHook(() =>
      useAgentComponentsViewState("agents:test")
    );
    expect(result.current.visibleColumns.has("type")).toBe(false);
    expect([...result.current.visibleColumns]).not.toContain("future-col");
  });

  it("resetColumns restores a hidden column to visible", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());
    const firstColumn = AGENT_COMPONENT_TOGGLEABLE_COLUMNS[0].id;

    expect(result.current.visibleColumns.has(firstColumn)).toBe(true);

    act(() => result.current.toggleColumn(firstColumn));
    expect(result.current.visibleColumns.has(firstColumn)).toBe(false);

    act(() => result.current.resetColumns());
    expect(result.current.visibleColumns.has(firstColumn)).toBe(true);
  });

  it("resetColumns restores ALL toggleable columns", () => {
    const { result } = renderHook(() => useAgentComponentsViewState());

    act(() => {
      for (const column of AGENT_COMPONENT_TOGGLEABLE_COLUMNS) {
        result.current.toggleColumn(column.id);
      }
    });
    for (const column of AGENT_COMPONENT_TOGGLEABLE_COLUMNS) {
      expect(result.current.visibleColumns.has(column.id)).toBe(false);
    }

    act(() => result.current.resetColumns());
    for (const column of AGENT_COMPONENT_TOGGLEABLE_COLUMNS) {
      expect(result.current.visibleColumns.has(column.id)).toBe(true);
    }
  });

  it("excludes always-rendered chrome (name, actions) from the toggleable list", () => {
    const toggleableIds: string[] = AGENT_COMPONENT_TOGGLEABLE_COLUMNS.map(
      (column) => column.id
    );
    expect(toggleableIds).not.toContain("name");
    expect(toggleableIds).not.toContain("actions");
    const { result } = renderHook(() => useAgentComponentsViewState());
    expect(result.current.visibleColumns.has("name" as never)).toBe(false);
    expect(result.current.visibleColumns.has("actions" as never)).toBe(false);
  });
});

describe("ISS-9447 M2: the Agent Components view-state version envelope", () => {
  function roundTrip(persistKey: string): Record<string, unknown> {
    const { unmount } = renderHook(() =>
      useAgentComponentsViewState(persistKey)
    );
    unmount();
    return JSON.parse(
      localStorage.getItem(`agents:saved-view:${persistKey}`) ?? "{}"
    );
  }

  it("round-trips a stored columnWidths map instead of overwriting it with {}", () => {
    localStorage.setItem(
      "agents:saved-view:agents:widths",
      JSON.stringify({
        columnWidths: { "future-column": 180, type: 200 },
        hiddenColumns: [],
        sortDir: AgentComponentSortDir.Asc,
        sortKey: AgentComponentSortKey.Name,
        viewStateVersions: { sort: 1 },
      })
    );

    const persisted = roundTrip("agents:widths");

    expect(persisted.columnWidths).toEqual({
      "future-column": 180,
      type: 200,
    });
  });
});
