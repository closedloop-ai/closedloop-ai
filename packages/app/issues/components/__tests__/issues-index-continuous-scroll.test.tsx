// @vitest-environment jsdom

import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { IssuesIndexView } from "@repo/app/issues/components/issues-index-view";
import { ARTIFACT_LIST_RESULTS_ATTRIBUTE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-results-attribute";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  createIssuesGroupedPagingApi,
  FLAT_NEXT_CURSOR,
  unboundedRequests,
} from "@repo/app/test/mocks/issues-grouped-paging-api";
import { createMemoryRouteWrapper } from "@repo/app/test/mocks/route-wrapper";
import { AFTER_ROWS_ROW_ID } from "@repo/design-system/lib/grid-table-v2-after-row";
import { isGridChromeRowId } from "@repo/design-system/lib/grid-table-v2-chrome-rows";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ enabled: new Set<string>() }));
const scroll = vi.hoisted(() => ({ nearEnd: false }));
const pageSizeState = vi.hoisted(() => ({ current: 25 }));
const sortState = vi.hoisted(() => {
  const state: { sortBy: string | null; sortDir: "asc" | "desc" } = {
    sortBy: null,
    sortDir: "asc",
  };
  return state;
});
vi.mock(
  import("@repo/app/shared/lib/list-near-end"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    nearEndOfList: () => scroll.nearEnd,
  })
);
const api = vi.hoisted(() => ({
  current: undefined as
    | ReturnType<typeof createIssuesGroupedPagingApi>
    | undefined,
}));

vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: (path: string) => api.current?.get(path),
    post: vi.fn(),
  }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => flags.enabled.has(key),
  useFeatureFlagEnabledOptional: (key: string) => flags.enabled.has(key),
  useFeatureFlagGate: (key: string) => ({
    enabled: flags.enabled.has(key),
    isReady: true,
  }),
  useFeatureFlagGateOptional: (key: string) => ({
    enabled: flags.enabled.has(key),
    isReady: true,
  }),
}));
vi.mock("@repo/app/tags/components/tag-picker", () => ({
  TagPicker: () => null,
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [], isError: false, isLoading: false }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock(
  "@repo/app/documents/hooks/use-favorite-artifact-ids",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/hooks/use-favorite-artifact-ids")
    >()),
    usePendingFavoriteArtifactIds: () => new Set<string>(),
  })
);
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-linked-branches", () => ({
  useArtifactLinkedBranches: () => ({
    data: undefined,
    isFetching: false,
    hasSettledRead: () => false,
  }),
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/components/documents-prototype-custom-fields")
    >()),
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      definitionsLoaded: true,
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
  })
);
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock("@repo/app/artifacts/components/artifact-list-bulk-actions", () => ({
  ArtifactListBulkActions: () => null,
}));
vi.mock("@repo/app/users/hooks/use-users", async () => {
  const { TEST_USER } = await import(
    "@repo/app/shared/test-fixtures/documents"
  );
  return { useCurrentUser: () => ({ data: TEST_USER }) };
});
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: () => [],
}));
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    clearSort: vi.fn(),
    setSort: vi.fn(),
    sortBy: sortState.sortBy,
    sortDir: sortState.sortDir,
  }),
}));
vi.mock("@repo/app/shared/hooks/use-scroll-restore", () => ({
  useScrollRestore: () => undefined,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (key: string) => key,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", async () => {
  const { useState } = await import("react");
  return {
    useViewStatePersistence: <Value,>(_key: string, initial: Value) => {
      const [value, setValue] = useState(initial);
      return [value, setValue, vi.fn()] as const;
    },
  };
});
vi.mock("@repo/app/shared/hooks/use-table-page-size-options", () => ({
  useTablePageSizeOptions: (requested: number) => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: [...new Set([pageSizeState.current, 25, 50, 100])],
    pageSize:
      requested === 50 || requested === 100 ? requested : pageSizeState.current,
  }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  scroll.nearEnd = false;
  pageSizeState.current = 25;
  sortState.sortBy = null;
  sortState.sortDir = "asc";
  api.current = createIssuesGroupedPagingApi();
  restoreWidth = stubContainerWidthPx(1440);
});

afterEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("ISS-13707 web Issues list (the shared view the web route mounts) paging by flag", () => {
  it("AC-1 AC-4 with continuous-scroll-lists on, keeps the loaded range and fetch size in the anchored footer", async () => {
    flags.enabled = new Set([CONTINUOUS_SCROLL_LISTS_FLAG_KEY]);
    render(<IssuesIndexView />, {
      wrapper: createMemoryRouteWrapper("/issues").wrapper,
    });
    await screen.findByText("Owned issue");
    const requests = api.current?.requests ?? [];
    expect(
      requests.some((params) => params.get("pageMode") === ListPageMode.Keyset)
    ).toBe(true);
    expect(requests.some((params) => params.has("offset"))).toBe(false);
    expect(unboundedRequests(requests)).toEqual([]);
    const pageSize = screen.getByRole("combobox", { name: "Rows per page" });
    expect(pageSize.closest(`[${ARTIFACT_LIST_RESULTS_ATTRIBUTE}]`)).toBeNull();
    expect(rangeReadout()).toBe("1–1 of 2 issues");
    expect(screen.queryByLabelText("Go to previous page")).toBeNull();
    expect(screen.queryByLabelText("Go to next page")).toBeNull();
    expect(screen.queryByRole("link", { name: "1" })).toBeNull();
    expect(
      requests.some((params) => params.get("cursor") === FLAT_NEXT_CURSOR)
    ).toBe(false);
    expect(screen.queryByText("Unassigned issue")).toBeNull();

    fireEvent.keyDown(pageSize, { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "50 / page" }));
    await waitFor(() =>
      expect(
        (api.current?.requests ?? []).some(
          (params) => params.get("limit") === "50"
        )
      ).toBe(true)
    );

    scroll.nearEnd = true;
    for (const element of document.querySelectorAll("*")) {
      fireEvent.scroll(element);
    }
    await screen.findByText("Unassigned issue");
    const pageTwo = (api.current?.requests ?? []).filter(
      (params) => params.get("cursor") === FLAT_NEXT_CURSOR
    );
    expect(pageTwo.length).toBeGreaterThan(0);
    for (const params of pageTwo) {
      expect(params.get("pageMode")).toBe(ListPageMode.Keyset);
      expect(params.get("limit")).toBe("50");
    }
    expect(rangeReadout()).toBe("1–2 of 2 issues");
    expect(screen.getAllByText("Owned issue")).toHaveLength(1);
    expect(screen.getAllByText("Unassigned issue")).toHaveLength(1);
    expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
  }, 20_000);

  it.each([
    ["on", [CONTINUOUS_SCROLL_LISTS_FLAG_KEY]],
    ["off", []],
  ])(
    "L5 with the flag %s, sends the list's sort and direction to the keyset read",
    async (_arm, keys) => {
      flags.enabled = new Set(keys);
      sortState.sortBy = "title";
      sortState.sortDir = "asc";
      const wrapper = createMemoryRouteWrapper("/issues").wrapper;
      const view = render(<IssuesIndexView />, { wrapper });
      const sentSort = (direction: string) =>
        (api.current?.requests ?? []).some((params) => {
          const expression = JSON.parse(
            params.get(LIST_QUERY_EXPRESSION_PARAM) ?? "{}"
          );
          return (
            params.get("pageMode") === ListPageMode.Keyset &&
            expression.sorts?.[0]?.field === DocumentListField.Title &&
            expression.sorts?.[0]?.direction === direction
          );
        });
      await waitFor(() => expect(sentSort(ListSortDirection.Asc)).toBe(true));
      sortState.sortDir = "desc";
      view.rerender(<IssuesIndexView />);
      await waitFor(() => expect(sentSort(ListSortDirection.Desc)).toBe(true));
      expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
    },
    20_000
  );

  it.each([
    ["on", [CONTINUOUS_SCROLL_LISTS_FLAG_KEY]],
    ["off", []],
  ])(
    "with the flag %s, draws a Project-sorted page in the server's order, the no-project row last",
    async (_arm, keys) => {
      flags.enabled = new Set(keys);
      sortState.sortBy = "project";
      sortState.sortDir = "asc";
      api.current = serverSortedIssuesApi();
      render(<IssuesIndexView />, {
        wrapper: createMemoryRouteWrapper("/issues").wrapper,
      });
      await screen.findByText("No project issue");
      expect(drawnRowIds()).toEqual(
        SERVER_SORTED_ISSUES.map((issue) => issue.id)
      );
    },
    20_000
  );

  it("AC-25 AC-27 AC-28 with continuous-scroll-lists off, a sorted view pages by number with the unsorted readout's noun and loads nothing on reaching the end", async () => {
    flags.enabled = new Set();
    pageSizeState.current = PAGED_PAGE_SIZE;
    api.current = pagedIssuesApi();
    const unsorted = render(<IssuesIndexView />, {
      wrapper: createMemoryRouteWrapper("/issues").wrapper,
    });
    await screen.findByText("Alpha issue");
    await waitFor(() => expect(rangeReadout()).toBeDefined());
    const noun = rangeReadout()?.split(" ").at(-1);
    unsorted.unmount();

    sortState.sortBy = "title";
    api.current = pagedIssuesApi();
    render(<IssuesIndexView />, {
      wrapper: createMemoryRouteWrapper("/issues").wrapper,
    });
    await screen.findByText("Alpha issue");
    expect(screen.getByText("Beta issue")).not.toBeNull();
    await waitFor(() => expect(rangeReadout()).toBe(`1–2 of 3 ${noun}`));
    expect(screen.getByLabelText("Rows per page")).not.toBeNull();
    const next = screen.getByLabelText("Go to next page");
    const rowWalks = () =>
      (api.current?.requests ?? []).filter(
        (params) =>
          params.get("pageMode") === ListPageMode.Keyset &&
          !params.has("view") &&
          !params.has("groupKey")
      );
    const cursorReads = () =>
      rowWalks().filter((params) => params.get("cursor") === PAGED_NEXT_CURSOR);
    expect(rowWalks().length).toBeGreaterThan(0);
    expect(cursorReads()).toHaveLength(0);
    expect(screen.queryByText("Gamma issue")).toBeNull();

    scroll.nearEnd = true;
    for (const element of document.querySelectorAll("*")) {
      fireEvent.scroll(element);
    }
    await act(async () => {
      await Promise.resolve();
    });
    expect(cursorReads()).toHaveLength(0);
    scroll.nearEnd = false;

    fireEvent.click(next);
    await screen.findByText("Gamma issue");
    expect(cursorReads()).toHaveLength(1);
    expect(screen.queryByText("Alpha issue")).toBeNull();
    await waitFor(() => expect(rangeReadout()).toBe(`3–3 of 3 ${noun}`));
    for (const params of rowWalks()) {
      expect(params.get("limit")).toBe(String(PAGED_PAGE_SIZE));
      expect(params.has("offset")).toBe(false);
    }
    expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
  }, 20_000);

  it("AC-4 with continuous-scroll-lists off, keeps the bounded offset page and its page numbers", async () => {
    flags.enabled = new Set();
    const base = createIssuesGroupedPagingApi();
    api.current = {
      ...base,
      get: async (path: string) => {
        const response = await base.get(path);
        return new URL(path, "https://api.test").searchParams.get(
          "includeTotal"
        ) === "true"
          ? { ...(response as object), total: 60, hasMore: true }
          : response;
      },
    };
    render(<IssuesIndexView />, {
      wrapper: createMemoryRouteWrapper("/issues").wrapper,
    });
    await screen.findByText("Owned issue");
    expect(await screen.findByLabelText("Go to next page")).not.toBeNull();
    expect(screen.getByLabelText("Rows per page")).not.toBeNull();
    expect(screen.getByLabelText("Go to previous page")).not.toBeNull();
    expect(screen.getByRole("link", { name: "2" })).not.toBeNull();
    const requests = api.current?.requests ?? [];
    expect(
      requests.some((params) => params.get("includeTotal") === "true")
    ).toBe(true);
    expect(
      requests.every(
        (params) =>
          params.get("pageMode") !== ListPageMode.Keyset ||
          params.get("limit") === "1"
      )
    ).toBe(true);
    expect(unboundedRequests(requests)).toEqual([]);
  }, 20_000);
});

function pagedIssuesApi(): ReturnType<typeof createIssuesGroupedPagingApi> {
  const requests: URLSearchParams[] = [];
  const pageInfo = {
    capability: LIST_PAGE_CAPABILITY,
    limit: PAGED_PAGE_SIZE,
    now: "2026-11-10T00:00:00.000Z",
  };
  const get = (path: string): Promise<unknown> => {
    const params = new URL(path, "https://api.test").searchParams;
    requests.push(params);
    if (params.get("pageMode") !== ListPageMode.Keyset) {
      return Promise.resolve({
        items: PAGED_ISSUES.slice(0, PAGED_PAGE_SIZE),
        total: PAGED_ISSUES.length,
        limit: Number(params.get("limit")),
        offset: 0,
        hasMore: true,
        appliedTypes: params.getAll("types"),
      });
    }
    if (params.get("cursor") === PAGED_NEXT_CURSOR) {
      return Promise.resolve({
        items: PAGED_ISSUES.slice(PAGED_PAGE_SIZE),
        hasMore: false,
        pageInfo,
      });
    }
    return Promise.resolve({
      items: PAGED_ISSUES.slice(0, PAGED_PAGE_SIZE),
      hasMore: true,
      nextCursor: PAGED_NEXT_CURSOR,
      total: PAGED_ISSUES.length,
      pageInfo,
    });
  };
  return { get, requests };
}

const PAGED_PAGE_SIZE = 2;
const PAGED_NEXT_CURSOR = "paged-issues-page-2";
const PAGED_ISSUES = ["Alpha", "Beta", "Gamma"].map((name, index) =>
  createMockDocument({
    id: `issue-paged-${index + 1}`,
    slug: `ISS-${index + 11}`,
    status: IssueStatus.Todo,
    title: `${name} issue`,
    type: DocumentType.Feature,
  })
);

function rangeReadout(): string | undefined {
  return Array.from(
    document.querySelectorAll('[role="status"]'),
    (element) => element.textContent ?? ""
  ).find((text) => RANGE_READOUT.test(text));
}

const RANGE_READOUT = /\d of \d/;

function serverSortedIssuesApi(): ReturnType<
  typeof createIssuesGroupedPagingApi
> {
  const requests: URLSearchParams[] = [];
  const get = (path: string): Promise<unknown> => {
    const params = new URL(path, "https://api.test").searchParams;
    requests.push(params);
    if (params.get("pageMode") !== ListPageMode.Keyset) {
      return Promise.resolve({
        items: SERVER_SORTED_ISSUES,
        total: SERVER_SORTED_ISSUES.length,
        limit: Number(params.get("limit")),
        offset: 0,
        hasMore: false,
        appliedTypes: params.getAll("types"),
      });
    }
    return Promise.resolve({
      items: SERVER_SORTED_ISSUES,
      hasMore: false,
      total: SERVER_SORTED_ISSUES.length,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: Number(params.get("limit")),
        now: "2026-11-10T00:00:00.000Z",
      },
    });
  };
  return { get, requests };
}

const SERVER_SORTED_ISSUES = [
  { name: "Alpha project issue", project: "Alpha" },
  { name: "Zulu project issue", project: "Zulu" },
  { name: "No project issue", project: null },
].map(({ name, project }, index) =>
  createMockDocument({
    id: `issue-server-sorted-${index + 1}`,
    slug: `ISS-${index + 21}`,
    status: IssueStatus.Todo,
    title: name,
    type: DocumentType.Feature,
    ...(project === null
      ? { project: null, projectId: null }
      : {
          project: { id: `project-${project}`, name: project },
          projectId: `project-${project}`,
        }),
  })
);

function drawnRowIds(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
    (row) => row.dataset.gridRowId ?? ""
  ).filter((id) => !(isGridChromeRowId(id) || id === AFTER_ROWS_ROW_ID));
}
