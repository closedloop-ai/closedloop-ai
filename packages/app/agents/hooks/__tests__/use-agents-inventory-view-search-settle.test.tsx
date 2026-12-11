import {
  AgentComponentSortDir,
  AgentComponentSortKey,
} from "@repo/api/src/types/agent-component";
import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import {
  AGENT_INVENTORY_SEARCH_SETTLE_MS,
  useAgentsInventoryView,
} from "../use-agents-inventory-view";
import { useTestInventoryControl } from "./use-test-inventory-control";

const TYPED_TERM = "orchestrator";

const PAUSE_AFTER_TYPING_MS = AGENT_INVENTORY_SEARCH_SETTLE_MS * 4;

function makeResult(): AgentComponentPageDataResult {
  return {
    items: [],
    filteredTotal: 0,
    totalPages: 1,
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

function recordingSource(searches: string[]): AgentComponentsDataSource {
  return {
    scope: "agent-components:test",
    honorsDateWindow: false,
    list: () => Promise.resolve({ items: [], total: 0 }),
    detail: () => Promise.reject(new Error("not used")),
    pageData: (request: AgentComponentPageDataRequest) => {
      searches.push(request.filters.search);
      return Promise.resolve(makeResult());
    },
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

function renderInventoryView(
  dataSource: AgentComponentsDataSource,
  boundedPageDataEnabled: boolean
) {
  return renderHook(
    () =>
      useAgentsInventoryView({
        supportsDateWindow: false,
        isViewReady: true,
        sortKey: AgentComponentSortKey.Name,
        sortDir: AgentComponentSortDir.Asc,
        pageSize: 50,
        control: useTestInventoryControl(),
        honestSourceEnabled: false,
        boundedPageDataEnabled,
      }),
    { wrapper: wrapperFor(dataSource) }
  );
}

describe("useAgentsInventoryView search settling (ISS-6822)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-08-16T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("issues a bounded number of reads while a word is typed, not one per character", async () => {
    const searches: string[] = [];
    const { result } = renderInventoryView(recordingSource(searches), true);

    await waitFor(() => expect(searches.length).toBeGreaterThan(0));
    const beforeTyping = searches.length;

    for (let index = 1; index <= TYPED_TERM.length; index += 1) {
      const prefix = TYPED_TERM.slice(0, index);
      act(() => {
        result.current.handleFiltersChange({
          ...result.current.filters,
          search: prefix,
        });
      });
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PAUSE_AFTER_TYPING_MS);
    });
    await waitFor(() => expect(searches.at(-1)).toBe(TYPED_TERM));

    const typingReads = searches.length - beforeTyping;
    expect(typingReads).toBeLessThanOrEqual(3);
    expect(searches.at(-1)).toBe(TYPED_TERM);
    expect(searches).not.toContain("orchestrato");
    expect(searches).not.toContain("orchestrat");
    expect(searches).not.toContain("orchestra");
  });

  it("does not settle the LEGACY branch, where the narrowing costs no read", () => {
    const searches: string[] = [];
    const { result } = renderInventoryView(recordingSource(searches), false);

    act(() => {
      result.current.handleFiltersChange({
        ...result.current.filters,
        search: "orc",
      });
    });

    expect(result.current.filters.search).toBe("orc");
    expect(searches).toEqual([]);
  });

  it("keeps the facet narrowing immediate — only the search term settles", async () => {
    const searches: string[] = [];
    const { result } = renderInventoryView(recordingSource(searches), true);

    await waitFor(() => expect(searches.length).toBeGreaterThan(0));
    const beforeClick = searches.length;

    act(() => {
      result.current.handleFiltersChange({
        ...result.current.filters,
        harnesses: [],
        collaborators: ["Ada"],
      });
    });

    await waitFor(() => expect(searches.length).toBeGreaterThan(beforeClick));
  });
});
