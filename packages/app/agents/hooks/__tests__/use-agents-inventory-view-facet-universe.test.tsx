import type { AgentComponentQueryFilters } from "@repo/api/src/types/agent-component";
import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import { useAgentsInventoryView } from "../use-agents-inventory-view";
import { useTestInventoryControl } from "./use-test-inventory-control";

const CURRENT_WINDOW_START = "2026-05-01T00:00:00.000Z";

function recordingSource(
  windows: AgentComponentQueryFilters[],
  honorsDateWindow: boolean
): AgentComponentsDataSource {
  return {
    scope: "agent-components:test",
    honorsDateWindow,
    list: (filters) => {
      windows.push(filters);
      return Promise.resolve({ items: [], total: 0, hasMore: false });
    },
    detail: () => Promise.reject(new Error("not used")),
  };
}

function wrapperFor(dataSource: AgentComponentsDataSource) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AppCoreStoryProviders>
        <AgentComponentsDataSourceProvider dataSource={dataSource}>
          {children}
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );
  };
}

function renderView(dataSource: AgentComponentsDataSource, supports: boolean) {
  return renderHook(
    () =>
      useAgentsInventoryView({
        startDate: CURRENT_WINDOW_START,
        supportsDateWindow: supports,
        isViewReady: true,
        sortKey: AgentComponentSortKey.Name,
        sortDir: AgentComponentSortDir.Asc,
        pageSize: 50,
        control: useTestInventoryControl(),
        honestSourceEnabled: false,
        boundedPageDataEnabled: false,
      }),
    { wrapper: wrapperFor(dataSource) }
  );
}

function unwindowedReads(
  windows: AgentComponentQueryFilters[]
): AgentComponentQueryFilters[] {
  return windows.filter((filters) => filters.startDate === undefined);
}

describe("useAgentsInventoryView facet universe (ISS-6888)", () => {
  it("reads the UNWINDOWED inventory for the facet options on a window-capable source", async () => {
    const windows: AgentComponentQueryFilters[] = [];
    const view = renderView(recordingSource(windows, true), true);

    await waitFor(() => expect(view.result.current.isLoading).toBe(false));
    await waitFor(() => expect(unwindowedReads(windows).length).toBe(1));

    expect(
      windows.some((filters) => filters.startDate === CURRENT_WINDOW_START)
    ).toBe(true);
  });

  it("does NOT issue that read on a source that ignores the window", async () => {
    const windows: AgentComponentQueryFilters[] = [];
    const view = renderView(recordingSource(windows, false), false);

    await waitFor(() => expect(view.result.current.isLoading).toBe(false));
    await waitFor(() =>
      expect(
        windows.some((filters) => filters.startDate === CURRENT_WINDOW_START)
      ).toBe(true)
    );
    expect(unwindowedReads(windows)).toEqual([]);
  });
});
