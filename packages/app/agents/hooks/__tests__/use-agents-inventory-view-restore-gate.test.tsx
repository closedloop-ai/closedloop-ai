import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import { useAgentsInventoryView } from "../use-agents-inventory-view";
import { useTestInventoryControl } from "./use-test-inventory-control";

function makeResult(): AgentComponentPageDataResult {
  return {
    items: [PREVIOUS_VISIT_ROW],
    filteredTotal: 3,
    totalPages: 3,
    page: 0,
    facets: { collaborators: [], sources: [], harnesses: [] },
    current: {
      components: 0,
      invocations: 0,
      locPerDollar: null,
      locPerDollarSampleSize: 0,
      collaborators: 0,
      hasVerifiableLocPerDollar: false,
      invocationsExact: true,
      invocationsPluginCoverage: [],
    },
  };
}

function recordingSource(sorts: AgentComponentSortKey[]) {
  const dataSource: AgentComponentsDataSource = {
    scope: "agent-components:test",
    honorsDateWindow: false,
    list: () => Promise.resolve({ items: [], total: 0 }),
    detail: () => Promise.reject(new Error("not used")),
    pageData: (request: AgentComponentPageDataRequest) => {
      sorts.push(request.sortBy);
      return Promise.resolve(makeResult());
    },
  };
  return dataSource;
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

function renderGatedView(
  dataSource: AgentComponentsDataSource,
  initial: { isViewReady: boolean; sortKey: AgentComponentSortKey }
) {
  return renderHook(
    (props: { isViewReady: boolean; sortKey: AgentComponentSortKey }) =>
      useAgentsInventoryView({
        supportsDateWindow: false,
        isViewReady: props.isViewReady,
        sortKey: props.sortKey,
        sortDir: AgentComponentSortDir.Asc,
        pageSize: 50,
        control: useTestInventoryControl(),
        honestSourceEnabled: false,
        boundedPageDataEnabled: true,
      }),
    { initialProps: initial, wrapper: wrapperFor(dataSource) }
  );
}

const PREVIOUS_VISIT_ROW = {
  id: "component-1",
  name: "orchestrator",
  kind: "agent",
} as unknown as AgentComponentPageDataResult["items"][number];

describe("useAgentsInventoryView restore gate (ISS-6141)", () => {
  it("issues NO bounded read while the persisted view is still restoring", async () => {
    const sorts: AgentComponentSortKey[] = [];
    const view = renderGatedView(recordingSource(sorts), {
      isViewReady: false,
      sortKey: AgentComponentSortKey.Name,
    });

    await waitFor(() => expect(view.result.current.isLoading).toBe(true));
    expect(sorts).toEqual([]);
  });

  it("issues exactly ONE bounded read, under the RESTORED sort, once the view settles", async () => {
    const sorts: AgentComponentSortKey[] = [];
    const view = renderGatedView(recordingSource(sorts), {
      isViewReady: false,
      sortKey: AgentComponentSortKey.Name,
    });

    view.rerender({
      isViewReady: true,
      sortKey: AgentComponentSortKey.Invocations,
    });

    await waitFor(() => expect(view.result.current.isLoading).toBe(false));
    expect(sorts).toEqual([AgentComponentSortKey.Invocations]);
  });

  it("zeroes a cached pre-restore page instead of serving it while the gate is closed", async () => {
    const sorts: AgentComponentSortKey[] = [];
    const view = renderGatedView(recordingSource(sorts), {
      isViewReady: true,
      sortKey: AgentComponentSortKey.Name,
    });
    await waitFor(() => expect(view.result.current.isLoading).toBe(false));
    expect(view.result.current.pageRows).toHaveLength(1);
    expect(view.result.current.totalPages).toBe(3);

    view.rerender({
      isViewReady: false,
      sortKey: AgentComponentSortKey.Name,
    });

    expect(view.result.current.pageRows).toEqual([]);
    expect(view.result.current.totalPages).toBe(1);
    expect(view.result.current.isLoading).toBe(true);
    expect(sorts).toEqual([AgentComponentSortKey.Name]);
  });
});
