import {
  AgentComponentGroupBy,
  AgentComponentSortDir,
  AgentComponentSortKey,
  AgentMetricMode,
} from "@repo/api/src/types/agent-component";
import { AGENTS_SAVED_VIEW_VERSION } from "@repo/app/agents/lib/agents-saved-view-migration";
import { ViewStateAxis } from "@repo/app/shared/lib/view-state-axes";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useAgentComponentsViewState } from "../use-agent-components-view-state";

const PERSIST_KEY = "agents:test";
const STORAGE_KEY = `agents:saved-view:${PERSIST_KEY}:u:user_test`;

function seedSavedView(
  sort: { sortKey: AgentComponentSortKey; sortDir: AgentComponentSortDir },
  version?: number
) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      columnOrder: [],
      groupBy: AgentComponentGroupBy.None,
      hiddenColumns: [],
      metricMode: AgentMetricMode.LocPerDollar,
      sortDir: sort.sortDir,
      sortKey: sort.sortKey,
      ...(version === undefined
        ? {}
        : { viewStateVersions: { [ViewStateAxis.Sort]: version } }),
    })
  );
}

function seedSavedViewRaw(fields: Record<string, unknown>) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      columnOrder: [],
      groupBy: AgentComponentGroupBy.None,
      hiddenColumns: [],
      metricMode: AgentMetricMode.LocPerDollar,
      ...fields,
    })
  );
}

function readSavedView(): {
  sortKey?: string;
  sortDir?: string;
  hiddenColumns?: string[];
  columnOrder?: string[];
  groupBy?: string;
  metricMode?: string;
  viewStateVersions?: Record<string, number>;
} {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

const LEGACY_STORED_SORT = {
  sortDir: AgentComponentSortDir.Asc,
  sortKey: AgentComponentSortKey.Name,
};

function withFlag() {
  return ({ children }: { children: ReactNode }) => (
    <AppCoreStoryProviders enabledFlags={[]}>{children}</AppCoreStoryProviders>
  );
}

afterEach(() => {
  localStorage.clear();
});

describe("useAgentComponentsViewState usage-first default sort (ISS-5005)", () => {
  it("a fresh view opens on the most-invoked components", async () => {
    const { result } = renderHook(() => useAgentComponentsViewState(), {
      wrapper: withFlag(),
    });

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("promotes a stored legacy sort to Invocations descending", async () => {
    seedSavedView(LEGACY_STORED_SORT);

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("touches only the sort — grouping, metric mode, hidden columns, and order survive", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnOrder: ["metric", "type"],
        groupBy: AgentComponentGroupBy.Harness,
        hiddenColumns: ["harness"],
        metricMode: AgentMetricMode.ValueIndex,
        sortDir: AgentComponentSortDir.Asc,
        sortKey: AgentComponentSortKey.Name,
      })
    );

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations)
    );
    expect(result.current.groupBy).toBe(AgentComponentGroupBy.Harness);
    expect(result.current.metricMode).toBe(AgentMetricMode.ValueIndex);
    expect(result.current.visibleColumns.has("harness")).toBe(false);
    expect(result.current.columnOrder).toEqual(["metric", "type"]);
  });

  it("persists the promoted sort AND its version, so the next load is a no-op", async () => {
    seedSavedView(LEGACY_STORED_SORT);

    renderHook(() => useAgentComponentsViewState(PERSIST_KEY), {
      wrapper: withFlag(),
    });

    await waitFor(() =>
      expect(readSavedView().viewStateVersions?.[ViewStateAxis.Sort]).toBe(
        AGENTS_SAVED_VIEW_VERSION
      )
    );
    expect(readSavedView().sortKey).toBe(AgentComponentSortKey.Invocations);
    expect(readSavedView().sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("leaves a user-chosen sort alone", async () => {
    const userChoice = {
      sortDir: AgentComponentSortDir.Desc,
      sortKey: AgentComponentSortKey.Sessions,
    };
    seedSavedView(userChoice);

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Sessions)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });

  it("does not fight a user who sorted back to Component ascending after migrating", async () => {
    seedSavedView(LEGACY_STORED_SORT, AGENTS_SAVED_VIEW_VERSION);

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Name)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Asc);
  });

  it("a malformed sort stamp degrades to unversioned and migrates without dropping other dimensions", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        columnOrder: ["metric", "type"],
        groupBy: AgentComponentGroupBy.Harness,
        hiddenColumns: ["harness"],
        metricMode: AgentMetricMode.ValueIndex,
        sortDir: AgentComponentSortDir.Asc,
        sortKey: AgentComponentSortKey.Name,
        viewStateVersions: { [ViewStateAxis.Sort]: "not-a-number" },
      })
    );

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
    expect(result.current.groupBy).toBe(AgentComponentGroupBy.Harness);
    expect(result.current.metricMode).toBe(AgentMetricMode.ValueIndex);
    expect(result.current.visibleColumns.has("harness")).toBe(false);
    expect(result.current.columnOrder).toEqual(["metric", "type"]);
    await waitFor(() =>
      expect(readSavedView().viewStateVersions?.[ViewStateAxis.Sort]).toBe(
        AGENTS_SAVED_VIEW_VERSION
      )
    );
  });

  it("a negative sort stamp degrades to unversioned and migrates", async () => {
    seedSavedViewRaw({
      sortDir: AgentComponentSortDir.Asc,
      sortKey: AgentComponentSortKey.Name,
      viewStateVersions: { [ViewStateAxis.Sort]: -1 },
    });

    const { result } = renderHook(
      () => useAgentComponentsViewState(PERSIST_KEY),
      { wrapper: withFlag() }
    );

    await waitFor(() =>
      expect(result.current.sortKey).toBe(AgentComponentSortKey.Invocations)
    );
    expect(result.current.sortDir).toBe(AgentComponentSortDir.Desc);
  });
});
