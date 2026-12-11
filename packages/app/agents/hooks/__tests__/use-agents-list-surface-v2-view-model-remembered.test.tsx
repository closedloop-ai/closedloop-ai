import {
  AgentComponentKind,
  type AgentComponentListResponse,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentPageDataRequest,
  reduceAgentComponentPageData,
} from "@repo/api/src/utils/agent-component-page-data";
import { DEFAULT_AGENT_COMPONENT_FILTERS } from "@repo/api/src/utils/agent-component-reduce";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import type { RememberedStored } from "../../../shared/remembered-view/remembered-view-policy";
import { userScopedKey } from "../../../shared/remembered-view/testing/contract-providers";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  FIXTURE_COMPONENTS,
  makeComponent,
} from "../../components/workspace/agent-component-fixtures";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import {
  AGENTS_REMEMBERED_VIEW,
  type AgentsRememberedFields,
} from "../../lib/agents-remembered-view";
import { AGENTS_TIME_RANGE_DEFAULT } from "../../lib/agents-timeframe";
import { useAgentsListSurfaceV2ViewModel } from "../use-agents-list-surface-v2-view-model";

const PERSIST_KEY = "agents:view-model-test";
const RECORD_KEY = userScopedKey(
  `${AGENTS_REMEMBERED_VIEW.keyPrefix}${PERSIST_KEY}`,
  { orgId: "org_test", userId: "user_test" }
);

const dataSource: AgentComponentsDataSource = {
  scope: "agent-components:test",
  honorsDateWindow: false,
  list: () =>
    Promise.resolve({
      items: FIXTURE_COMPONENTS,
      total: FIXTURE_COMPONENTS.length,
    } satisfies AgentComponentListResponse),
  detail: () => Promise.reject(new Error("not used")),
};

afterEach(() => {
  localStorage.clear();
});

function renderViewModel(
  href: string,
  source: AgentComponentsDataSource = dataSource,
  enabledFlags: readonly string[] = []
) {
  const navigation = createMemoryNavigation({ initialPath: href });
  const view = renderHook(() => useAgentsListSurfaceV2ViewModel(PERSIST_KEY), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        enabledFlags={enabledFlags}
        navigationAdapter={navigation.adapter}
      >
        <AgentComponentsDataSourceProvider dataSource={source}>
          {children}
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    ),
  });
  return { navigation, view };
}

function storedRecord(): RememberedStored<AgentsRememberedFields> {
  return JSON.parse(localStorage.getItem(RECORD_KEY) ?? "{}");
}

describe("Agents list remembered options (PLN-2273 Step 11)", () => {
  it("paging under a ?kind= link writes the page to the link and stores nothing (PLN-2230 D2)", async () => {
    const { navigation, view } = renderViewModel(
      `/agents?kind=${AgentComponentKind.Skill}`
    );
    await waitFor(() => expect(view.result.current.flatItems).not.toEqual([]));
    expect(view.result.current.activeKindTab).toBe(AgentComponentKind.Skill);
    expect(storedRecord().kind).toBeUndefined();

    act(() => view.result.current.onPageChange(1));

    expect(storedRecord()).toEqual({});
    expect(navigation.getCurrentHref()).toBe(
      `/agents?kind=${AgentComponentKind.Skill}&page=2`
    );
  });

  it("AC-11.5: a kind change returns to the first page, and a bare visit restores the kind into the URL", async () => {
    const first = renderViewModel("/agents?page=3");
    await waitFor(() =>
      expect(first.view.result.current.flatItems).not.toEqual([])
    );

    act(() =>
      first.view.result.current.onKindTabChange(AgentComponentKind.Command)
    );
    expect(storedRecord().kind).toBe(AgentComponentKind.Command);
    expect(storedRecord().timeRange).toBe(AGENTS_TIME_RANGE_DEFAULT);
    expect(first.navigation.getCurrentHref()).toBe(
      `/agents?kind=${AgentComponentKind.Command}`
    );
    first.view.unmount();

    const bare = renderViewModel("/agents");
    await waitFor(() =>
      expect(bare.view.result.current.activeKindTab).toBe(
        AgentComponentKind.Command
      )
    );
    await waitFor(() =>
      expect(bare.navigation.getCurrentHref()).toBe(
        `/agents?kind=${AgentComponentKind.Command}`
      )
    );
  });

  it("shows the last page for a linked page past the population and leaves the link alone", async () => {
    const { navigation, view } = renderViewModel("/agents?page=8");
    await waitFor(() => expect(view.result.current.flatItems).not.toEqual([]));
    expect(view.result.current.totalPages).toBe(1);
    expect(view.result.current.page).toBe(0);
    expect(navigation.getCurrentHref()).toBe("/agents?page=8");
  });

  it("R5: a stored departed collaborator and source stay applied while the read is pending, then drop once its facets settle", async () => {
    const storedFilters = {
      collaborators: ["bob", "departed-collaborator"],
      harnesses: [],
      search: "",
      sources: ["repo-a", "departed/repo"],
    };
    localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({ filters: storedFilters, kind: "all" })
    );
    let settleRead: (response: AgentComponentListResponse) => void = () => {
      throw new Error("the inventory read never started");
    };
    const deferredSource: AgentComponentsDataSource = {
      ...dataSource,
      list: () =>
        new Promise((resolve) => {
          settleRead = resolve;
        }),
    };
    const { view } = renderViewModel("/agents", deferredSource);

    await waitFor(() =>
      expect(view.result.current.filters.collaborators).toEqual(
        storedFilters.collaborators
      )
    );
    expect(view.result.current.filters.sources).toEqual(storedFilters.sources);

    const authored = FIXTURE_COMPONENTS.map((row) =>
      makeComponent({ ...row, collaborators: ["bob"] })
    );
    act(() => settleRead({ items: authored, total: authored.length }));

    await waitFor(() =>
      expect(view.result.current.filters.collaborators).toEqual(["bob"])
    );
    expect(view.result.current.filters.sources).toEqual(["repo-a"]);
    expect(storedRecord().filters).toEqual(storedFilters);
  });

  it("bounded read: sends the linked page unclamped, shows the producer's clamped page, and drops a departed collaborator once page data settles", async () => {
    const storedFilters = {
      ...DEFAULT_AGENT_COMPONENT_FILTERS,
      collaborators: ["bob", "departed-collaborator"],
    };
    localStorage.setItem(
      RECORD_KEY,
      JSON.stringify({
        filters: storedFilters,
        kind: "all",
      } satisfies RememberedStored<AgentsRememberedFields>)
    );
    const authored = FIXTURE_COMPONENTS.map((row) =>
      makeComponent({ ...row, collaborators: ["bob"] })
    );
    const requests: AgentComponentPageDataRequest[] = [];
    let settleFirstRead: () => void = () => {
      throw new Error("the page-data read never started");
    };
    const boundedSource: AgentComponentsDataSource = {
      ...dataSource,
      list: () =>
        Promise.reject(new Error("the bounded branch reads pageData")),
      pageData: (request) => {
        requests.push(request);
        const data = reduceAgentComponentPageData(
          { current: authored, universe: authored },
          request
        );
        if (requests.length > 1) {
          return Promise.resolve(data);
        }
        return new Promise((resolve) => {
          settleFirstRead = () => resolve(data);
        });
      },
    };
    const { view } = renderViewModel("/agents?page=8", boundedSource, [
      AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY,
    ]);

    await waitFor(() => expect(requests).not.toEqual([]));
    expect(requests[0].page).toBe(7);
    expect(view.result.current.filters.collaborators).toEqual(
      storedFilters.collaborators
    );

    act(() => settleFirstRead());

    await waitFor(() =>
      expect(view.result.current.filters.collaborators).toEqual(["bob"])
    );
    expect(view.result.current.page).toBe(0);
    expect(view.result.current.flatItems).not.toEqual([]);
    for (const request of requests) {
      expect(request.page).toBe(7);
    }
    expect(storedRecord().filters).toEqual(storedFilters);
  });
});
