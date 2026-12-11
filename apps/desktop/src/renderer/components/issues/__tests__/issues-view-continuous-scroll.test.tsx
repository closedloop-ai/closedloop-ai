import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  createIssuesGroupedPagingApi,
  FLAT_NEXT_CURSOR,
  unboundedRequests,
} from "@repo/app/test/mocks/issues-grouped-paging-api";
import { createRouteWrapper } from "@repo/app/test/mocks/route-wrapper";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../../../navigation/desktop-adapter";
import { IssuesView } from "../issues-view";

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
  useTablePageSizeOptions: () => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: [...new Set([pageSizeState.current, 25, 50, 100])],
    pageSize: pageSizeState.current,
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
vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({ IssueCreationDialog: () => null })
);
vi.mock("@closedloop-ai/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const navigations: DesktopNavigation[] = [];

function trackNavigation(navigation: DesktopNavigation): DesktopNavigation {
  navigations.push(navigation);
  return navigation;
}

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  scroll.nearEnd = false;
  pageSizeState.current = 25;
  sortState.sortBy = null;
  sortState.sortDir = "asc";
  globalThis.window.history.replaceState({}, "", "/#/issues");
  api.current = createIssuesGroupedPagingApi();
  restoreWidth = stubContainerWidthPx(1440);
});

afterEach(() => {
  for (const navigation of navigations.splice(0)) {
    navigation.dispose();
  }
  globalThis.window.history.replaceState({}, "", "/");
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("ISS-13707 Desktop Issues host paging by flag", () => {
  it("AC-1 AC-4 with continuous-scroll-lists on, reads the default view by keyset with no page numbers", async () => {
    flags.enabled = new Set([CONTINUOUS_SCROLL_LISTS_FLAG_KEY]);
    render(<IssuesView />, {
      wrapper: createRouteWrapper(
        trackNavigation(createDesktopNavigation()).adapter
      ),
    });
    await screen.findByText("Owned issue");
    const requests = api.current?.requests ?? [];
    expect(
      requests.some((params) => params.get("pageMode") === ListPageMode.Keyset)
    ).toBe(true);
    expect(requests.some((params) => params.has("offset"))).toBe(false);
    expect(unboundedRequests(requests)).toEqual([]);
    expect(screen.queryByLabelText("Go to next page")).toBeNull();
    expect(
      requests.some((params) => params.get("cursor") === FLAT_NEXT_CURSOR)
    ).toBe(false);
    expect(screen.queryByText("Unassigned issue")).toBeNull();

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
      expect(Number(params.get("limit"))).toBeGreaterThan(1);
    }
    expect(screen.getAllByText("Owned issue")).toHaveLength(1);
    expect(screen.getAllByText("Unassigned issue")).toHaveLength(1);
    expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
  }, 20_000);

  it("AC-25 AC-27 AC-28 with continuous-scroll-lists off, a sorted view pages by number with the unsorted readout's noun and loads nothing on reaching the end", async () => {
    flags.enabled = new Set();
    pageSizeState.current = PAGED_PAGE_SIZE;
    api.current = pagedIssuesApi();
    const unsorted = render(<IssuesView />, {
      wrapper: createRouteWrapper(
        trackNavigation(createDesktopNavigation()).adapter
      ),
    });
    await screen.findByText("Alpha issue");
    await waitFor(() => expect(rangeReadout()).toBeDefined());
    const noun = rangeReadout()?.split(" ").at(-1);
    unsorted.unmount();

    sortState.sortBy = "title";
    api.current = pagedIssuesApi();
    render(<IssuesView />, {
      wrapper: createRouteWrapper(
        trackNavigation(createDesktopNavigation()).adapter
      ),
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
    render(<IssuesView />, {
      wrapper: createRouteWrapper(
        trackNavigation(createDesktopNavigation()).adapter
      ),
    });
    await screen.findByText("Owned issue");
    expect(await screen.findByLabelText("Go to next page")).not.toBeNull();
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
