// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
} from "@repo/api/src/types/list-page-contract";
import { ListSortDirection } from "@repo/api/src/types/list-query-expression";
import type { ArtifactListProps } from "@repo/app/artifacts/components/artifact-list";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import {
  DOCUMENTS_INDEX_PAGE_SIZE_KEY,
  DOCUMENTS_INDEX_SCROLL_KEY,
  DOCUMENTS_INDEX_STORAGE_KEY,
} from "@repo/app/documents/components/index/documents-index-keys";
import { DocumentsUniversalIndexView } from "@repo/app/documents/components/index/documents-universal-index-view";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import {
  createMockDocument,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import {
  createTestQueryClient,
  createWrapper,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  keyReady: false,
  keyValueNull: false,
  pageSize: 25,
  sortBy: null as SortKey | null,
  sortDir: "asc" as "asc" | "desc",
  rosterLoading: false,
  artifactListProps: vi.fn(),
}));

vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock(
  "@repo/app/artifacts/components/artifact-list",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/artifacts/components/artifact-list")
      >();
    return {
      ...actual,
      ArtifactList: (props: ArtifactListProps) => {
        mocks.artifactListProps(props);
        return <actual.ArtifactList {...props} />;
      },
    };
  }
);

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: mocks.get }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => {
  return {
    useFeatureFlagEnabled: () => false,
    useFeatureFlagEnabledOptional: () => false,
    useFeatureFlagGate: () => ({
      enabled: false,
      isReady: true,
    }),
    useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
  };
});
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (key: string) =>
    mocks.keyReady && !mocks.keyValueNull ? `org-a::${key}` : null,
  useViewStateKeyResolution: (key: string) => ({
    key: mocks.keyReady && !mocks.keyValueNull ? `org-a::${key}` : null,
    isReady: mocks.keyReady,
  }),
}));
vi.mock(
  "@repo/app/documents/hooks/use-documents-index-paging",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useDocumentsIndexPageClamp: () => undefined,
    useDocumentsIndexPaging: () => ({
      isPageSizeReady: true,
      offset: 0,
      page: 0,
      pageSize: mocks.pageSize,
      setPage: vi.fn(),
    }),
  })
);
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [], isError: false, isLoading: false }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isLoading: false }),
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock(
  "@repo/app/documents/components/table/documents-bulk-actions",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    DocumentsBulkActions: () => null,
    useDocumentsBulkActionDescriptors: () => [],
  })
);
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: () => vi.fn(async () => true),
}));
vi.mock("@repo/app/documents/components/index/documents-create-action", () => ({
  useDocumentsCreateAction: () => vi.fn(),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: { id: "user-a", firstName: "A" } }),
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: () => [],
  useOrgUsersPopoverQuery: () => ({
    users: [],
    isLoading: mocks.rosterLoading,
  }),
}));
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    clearSort: vi.fn(),
    setSort: vi.fn(),
    sortBy: mocks.sortBy,
    sortDir: mocks.sortDir,
  }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    navigate: vi.fn(),
    replace: (href: string) =>
      globalThis.window.history.replaceState({}, "", href),
  }),
}));
vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => globalThis.window.location.pathname,
}));
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () =>
    new URLSearchParams(globalThis.window.location.search),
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

const DOCUMENT_TYPES = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Doc,
];
const STORED_RANGE_KEY = ownRecordKey(
  `${ARTIFACT_LIST_DOCUMENTS_VIEW.keyPrefix}${DOCUMENTS_INDEX_STORAGE_KEY}`
);
const STORED_SCROLL_KEY = `org-a::${DOCUMENTS_INDEX_SCROLL_KEY}`;

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/documents");
  mocks.keyReady = false;
  mocks.keyValueNull = false;
  mocks.pageSize = 25;
  mocks.sortBy = null;
  mocks.sortDir = "asc";
  mocks.rosterLoading = false;
  mocks.artifactListProps.mockClear();
  mocks.get.mockReset();
  mocks.get.mockImplementation((path: string) => {
    if (!path.startsWith("/documents?")) {
      return Promise.resolve([]);
    }
    const params = new URLSearchParams(path.split("?")[1]);
    if (params.get("pageMode") === ListPageMode.Keyset) {
      return Promise.resolve({
        items: [],
        total: 0,
        hasMore: false,
        pageInfo: {
          capability: LIST_PAGE_CAPABILITY,
          limit: 25,
          now: "2026-10-29T18:00:00.000Z",
        },
      });
    }
    if (params.get("includeTotal") === "true") {
      return Promise.resolve({
        items: [],
        total: 0,
        limit: 25,
        offset: 0,
        hasMore: false,
        appliedTypes: DOCUMENT_TYPES,
      });
    }
    return Promise.resolve([]);
  });
  restoreWidth = stubContainerWidthPx(1440);
});

afterEach(() => {
  vi.useRealTimers();
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("ISS-14571 the Documents window kept before the remembered view", () => {
  const LEGACY_RANGE_KEY = `${artifactListPersistenceKey(
    `org-a::${DOCUMENTS_INDEX_STORAGE_KEY}`
  )}:date-range`;

  it("issues the first read for a window stored only under the legacy key", async () => {
    globalThis.localStorage.setItem(
      LEGACY_RANGE_KEY,
      JSON.stringify({ data: "all", savedAt: Date.UTC(2026, 0, 1) })
    );
    mocks.keyReady = true;

    render(<DocumentsUniversalIndexView />, { wrapper: createWrapper() });
    await waitFor(() =>
      expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
    );

    expect(issuedDocumentsRequests()).toEqual([
      {
        recencyDays: null,
        pageMode: ListPageMode.Keyset,
        includeTotal: null,
        limit: "25",
        offset: null,
        cursor: null,
      },
    ]);
  });

  it("reads the remembered window over the legacy one, and hands the list the paged read's rows-per-page key", async () => {
    globalThis.localStorage.setItem(
      STORED_RANGE_KEY,
      JSON.stringify({ dateRange: "90d" })
    );
    globalThis.localStorage.setItem(
      LEGACY_RANGE_KEY,
      JSON.stringify({ data: "all", savedAt: Date.UTC(2026, 0, 1) })
    );
    mocks.keyReady = true;

    render(<DocumentsUniversalIndexView />, { wrapper: createWrapper() });
    await waitFor(() =>
      expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
    );

    expect(issuedDocumentsRequests().map((read) => read.recencyDays)).toEqual([
      "90",
    ]);
    expect(
      mocks.artifactListProps.mock.calls.at(-1)?.[0]?.legacyPageSizeKey
    ).toBe(`org-a::${DOCUMENTS_INDEX_PAGE_SIZE_KEY}`);
  });
});

describe("ISS-13111 A4 first Documents read", () => {
  it("AC-001 AC-003 requests document types only", async () => {
    mocks.keyReady = true;

    render(<DocumentsUniversalIndexView />, {
      wrapper: createWrapper(),
    });

    await waitFor(() =>
      expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
    );
    const listPaths = mocks.get.mock.calls
      .map(([path]) => String(path))
      .filter((path) => path.startsWith("/documents?"));
    expect(listPaths.length).toBeGreaterThan(0);
    for (const path of listPaths) {
      const types = new URLSearchParams(path.split("?")[1]).getAll("types");
      expect(types).toEqual([
        DocumentType.Prd,
        DocumentType.ImplementationPlan,
        DocumentType.Doc,
      ]);
    }
  });

  it("passes the roster pending state through the Documents host", async () => {
    mocks.keyReady = true;
    mocks.rosterLoading = true;
    const { rerender } = render(<DocumentsUniversalIndexView />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(mocks.artifactListProps).toHaveBeenCalled());
    expect(
      mocks.artifactListProps.mock.calls.at(-1)?.[0]?.teamMembersLoading
    ).toBe(true);
    mocks.rosterLoading = false;
    rerender(<DocumentsUniversalIndexView />);
    expect(
      mocks.artifactListProps.mock.calls.at(-1)?.[0]?.teamMembersLoading
    ).toBe(false);
  });
  it("issues the linked 90-day range before the remembered seven-day range", async () => {
    globalThis.localStorage.setItem(
      STORED_RANGE_KEY,
      JSON.stringify({ dateRange: "7d" })
    );
    globalThis.window.history.replaceState({}, "", "/documents?range=90d");
    mocks.keyReady = true;

    render(<DocumentsUniversalIndexView />, {
      wrapper: withPageUrlNavigation(createWrapper()),
    });
    await waitFor(() =>
      expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
    );
    expect(issuedDocumentsRequests()).toEqual([
      {
        recencyDays: "90",
        pageMode: ListPageMode.Keyset,
        includeTotal: null,
        limit: "25",
        offset: null,
        cursor: null,
      },
    ]);
  });

  it("reads with memory-only defaults when the view-state key settles as null", async () => {
    mocks.keyReady = true;
    mocks.keyValueNull = true;

    render(<DocumentsUniversalIndexView />, {
      wrapper: createWrapper(),
    });
    await waitFor(() =>
      expect(issuedDocumentsRequests()).toEqual([
        {
          recencyDays: "7",
          pageMode: ListPageMode.Keyset,
          includeTotal: null,
          limit: "25",
          offset: null,
          cursor: null,
        },
      ])
    );
  });
  it.each([
    ["all", null],
    ["90d", "90"],
    [null, "7"],
  ] as const)(
    "opens on stored %s with no earlier window request",
    async (stored, expectedDays) => {
      if (stored !== null) {
        globalThis.localStorage.setItem(
          STORED_RANGE_KEY,
          JSON.stringify({ dateRange: stored })
        );
      }
      const { rerender } = render(<DocumentsUniversalIndexView />, {
        wrapper: createWrapper(),
      });
      const beforeKey = issuedDocumentsRequests();

      mocks.keyReady = true;
      rerender(<DocumentsUniversalIndexView />);
      await waitFor(() =>
        expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
      );
      const issued = issuedDocumentsRequests();
      const first = issued[0];

      expect({ beforeKey, first, issued }).toEqual({
        beforeKey: [],
        first: {
          recencyDays: expectedDays,
          pageMode: ListPageMode.Keyset,
          includeTotal: null,
          limit: "25",
          offset: null,
          cursor: null,
        },
        issued: [
          {
            recencyDays: expectedDays,
            pageMode: ListPageMode.Keyset,
            includeTotal: null,
            limit: "25",
            offset: null,
            cursor: null,
          },
        ],
      });
    }
  );

  it("waits for the stored window through SSR hydration", async () => {
    mocks.keyReady = true;
    globalThis.localStorage.setItem(
      STORED_RANGE_KEY,
      JSON.stringify({ dateRange: "90d" })
    );
    const Wrapper = createWrapperWithClient(createTestQueryClient());
    const view = (
      <Wrapper>
        <DocumentsUniversalIndexView />
      </Wrapper>
    );
    const container = globalThis.document.createElement("div");
    container.innerHTML = renderToString(view);
    globalThis.document.body.appendChild(container);
    const beforeHydration = issuedDocumentsRequests();
    let root: Root | undefined;
    try {
      act(() => {
        root = hydrateRoot(container, view);
      });
      await waitFor(() =>
        expect(issuedDocumentsRequests().length).toBeGreaterThan(0)
      );
      const issued = issuedDocumentsRequests();
      expect({ beforeHydration, issued }).toEqual({
        beforeHydration: [],
        issued: [
          {
            recencyDays: "90",
            pageMode: ListPageMode.Keyset,
            includeTotal: null,
            limit: "25",
            offset: null,
            cursor: null,
          },
        ],
      });
    } finally {
      act(() => root?.unmount());
      container.remove();
    }
  });
});

describe("ISS-13111 A1 and K1 paged server order", () => {
  it("resets the appended walk and scroll position when the sort changes", async () => {
    mocks.keyReady = true;
    mocks.pageSize = 2;
    const document = createMockDocument({ id: "first", title: "First" });
    mocks.get.mockImplementation((path: string) => {
      if (!path.startsWith("/documents?")) {
        return Promise.resolve([]);
      }
      return Promise.resolve(keysetPage([document], false));
    });
    const { rerender } = render(<DocumentsUniversalIndexView />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(renderedRowIds()).toEqual(["first"]));
    const scroller = documentResultScroller();
    scroller.scrollTop = 700;

    mocks.sortBy = SortKey.Slug;
    rerender(<DocumentsUniversalIndexView />);
    await waitFor(() =>
      expect(
        mocks.get.mock.calls
          .map(([path]) => String(path))
          .filter((path) => path.startsWith("/documents?"))
      ).toHaveLength(2)
    );
    expect(scroller.scrollTop).toBe(0);
    const next = new URLSearchParams(
      String(mocks.get.mock.calls.at(-1)?.[0]).split("?")[1]
    );
    expect(next.get("cursor")).toBeNull();
    expect(JSON.parse(next.get("listQuery") ?? "").sorts).toEqual([
      { field: DocumentListField.Slug, direction: ListSortDirection.Asc },
    ]);
  });

  it.each([
    [SortKey.Slug, DocumentListField.Slug],
    [SortKey.Assignee, DocumentListField.Owner],
  ] as const)(
    "appends descending %s pages with the empty value last and no client re-sort",
    async (sortBy, serverField) => {
      mocks.keyReady = true;
      mocks.pageSize = 2;
      mocks.sortBy = sortBy;
      mocks.sortDir = "desc";
      const owner = (id: string, name: string) => ({
        ...TEST_USER,
        id,
        firstName: name,
        lastName: "",
      });
      const documents = [
        createMockDocument({
          id: "zulu",
          title: "Zulu",
          slug: "zulu",
          assigneeId: "user-zulu",
          assignee: owner("user-zulu", "Zulu"),
          updatedAt: new Date("2026-10-28T18:00:00.000Z"),
        }),
        createMockDocument({
          id: "beta",
          title: "Beta",
          slug: "beta",
          assigneeId: "user-beta",
          assignee: owner("user-beta", "Beta"),
          updatedAt: new Date("2026-10-28T18:00:00.000Z"),
        }),
        createMockDocument({
          id: "alpha",
          title: "Alpha",
          slug: "alpha",
          assigneeId: "user-alpha",
          assignee: owner("user-alpha", "Alpha"),
          updatedAt: new Date("2026-10-28T18:00:00.000Z"),
        }),
        createMockDocument({
          id: "empty",
          title: "No value",
          slug: "",
          assigneeId: null,
          assignee: null,
          updatedAt: new Date("2026-10-28T18:00:00.000Z"),
        }),
      ];
      mocks.get.mockImplementation((path: string) => {
        if (!path.startsWith("/documents?")) {
          return Promise.resolve([]);
        }
        const params = new URLSearchParams(path.split("?")[1]);
        if (params.get("pageMode") !== ListPageMode.Keyset) {
          return Promise.resolve([]);
        }
        const next = params.get("cursor") !== null;
        return Promise.resolve({
          items: next ? documents.slice(2) : documents.slice(0, 2),
          total: next ? undefined : 4,
          hasMore: !next,
          ...(next ? {} : { nextCursor: "next" }),
          pageInfo: {
            capability: LIST_PAGE_CAPABILITY,
            limit: 2,
            now: "2026-10-29T18:00:00.000Z",
          },
        });
      });

      render(<DocumentsUniversalIndexView />, {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(renderedRowIds()).toEqual(["zulu", "beta"]));
      const firstPath = mocks.get.mock.calls.find((call) =>
        String(call[0]).startsWith("/documents?")
      )?.[0];
      if (typeof firstPath !== "string") {
        throw new Error("First Documents read did not issue a request");
      }
      const first = new URLSearchParams(firstPath.split("?")[1]);
      expect(first.get("pageMode")).toBe(ListPageMode.Keyset);
      expect(first.get("limit")).toBe("2");
      expect(JSON.parse(first.get("listQuery") ?? "").sorts).toEqual([
        { field: serverField, direction: ListSortDirection.Desc },
      ]);

      const scroller = globalThis.document.querySelector<HTMLElement>(
        "[data-artifact-list-results]"
      );
      if (!scroller) {
        throw new Error("Documents result scroller did not mount");
      }
      Object.defineProperties(scroller, {
        clientHeight: { configurable: true, value: 400 },
        scrollHeight: { configurable: true, value: 1200 },
      });
      scroller.scrollTop = 700;
      fireEvent.scroll(scroller);
      await waitFor(() =>
        expect(renderedRowIds()).toEqual(["zulu", "beta", "alpha", "empty"])
      );
      const requests = mocks.get.mock.calls
        .map((call) => String(call[0]))
        .filter((path) => path.startsWith("/documents?"))
        .map((path) => new URLSearchParams(path.split("?")[1]));
      expect(requests).toHaveLength(2);
      expect(
        requests.every(
          (params) =>
            params.get("pageMode") === ListPageMode.Keyset &&
            params.get("limit") === "2" &&
            params.get("offset") === null
        )
      ).toBe(true);
    }
  );

  it("shows skeleton rows while the near-end page is fetching", async () => {
    mocks.keyReady = true;
    mocks.pageSize = 2;
    const firstPage = [
      createMockDocument({ id: "first", title: "First" }),
      createMockDocument({ id: "second", title: "Second" }),
    ];
    const nextPage = [
      createMockDocument({ id: "third", title: "Third" }),
      createMockDocument({ id: "fourth", title: "Fourth" }),
    ];
    const nextRead = deferred<ReturnType<typeof keysetPage>>();
    mocks.get.mockImplementation((path: string) => {
      if (!path.startsWith("/documents?")) {
        return Promise.resolve([]);
      }
      const params = new URLSearchParams(path.split("?")[1]);
      if (params.get("pageMode") !== ListPageMode.Keyset) {
        return Promise.resolve([]);
      }
      if (params.get("cursor") !== null) {
        return nextRead.promise;
      }
      return Promise.resolve(keysetPage(firstPage, true, "next"));
    });

    render(<DocumentsUniversalIndexView />, {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(renderedRowIds()).toEqual(["first", "second"]));
    const scroller = documentResultScroller();
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 1200 },
    });
    scroller.scrollTop = 700;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(issuedDocumentsRequests()).toHaveLength(2));
    const pagePaths = mocks.get.mock.calls
      .map(([path]) => String(path))
      .filter((path) => path.startsWith("/documents?"));
    expect(pagePaths).toHaveLength(2);
    for (const path of pagePaths) {
      expect(new URLSearchParams(path.split("?")[1]).getAll("types")).toEqual([
        DocumentType.Prd,
        DocumentType.ImplementationPlan,
        DocumentType.Doc,
      ]);
    }

    const busyRows = scroller.querySelector('[aria-busy="true"]');
    const loadingRowCount =
      busyRows?.querySelectorAll("[data-paged-list-loading-row]").length ?? 0;
    nextRead.resolve(keysetPage(nextPage, false));
    await waitFor(() =>
      expect(renderedRowIds()).toEqual(["first", "second", "third", "fourth"])
    );

    expect(loadingRowCount).toBe(6);
  });

  it("loads enough pages to restore the saved continuous-scroll position", async () => {
    mocks.keyReady = true;
    mocks.pageSize = 2;
    globalThis.localStorage.setItem(
      STORED_SCROLL_KEY,
      JSON.stringify({ savedAt: Date.now(), data: 1000 })
    );
    const pages = [
      ["one", "two"],
      ["three", "four"],
      ["five", "six"],
      ["seven", "eight"],
    ].map((ids) => ids.map((id) => createMockDocument({ id, title: id })));
    mocks.get.mockImplementation((path: string) => {
      if (!path.startsWith("/documents?")) {
        return Promise.resolve([]);
      }
      const params = new URLSearchParams(path.split("?")[1]);
      if (params.get("pageMode") !== ListPageMode.Keyset) {
        return Promise.resolve([]);
      }
      const cursor = params.get("cursor");
      const pageIndex = cursor === null ? 0 : Number(cursor);
      return Promise.resolve(
        keysetPage(
          pages[pageIndex] ?? [],
          pageIndex < pages.length - 1,
          String(pageIndex + 1)
        )
      );
    });
    const restoreGeometry = stubDocumentResultGeometry();
    try {
      render(<DocumentsUniversalIndexView />, {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(renderedRowIds()).toHaveLength(8));
      await waitFor(() =>
        expect(documentResultScroller().scrollTop).toBe(1000)
      );
    } finally {
      restoreGeometry();
    }
  });
});

function issuedDocumentsRequests() {
  return mocks.get.mock.calls
    .map((call) => call[0] as string)
    .filter((path) => path.startsWith("/documents?"))
    .map((path) => {
      const params = new URLSearchParams(path.split("?")[1]);
      return {
        recencyDays: params.get("recencyDays"),
        pageMode: params.get("pageMode"),
        includeTotal: params.get("includeTotal"),
        limit: params.get("limit"),
        offset: params.get("offset"),
        cursor: params.get("cursor"),
      };
    });
}

function renderedRowIds(): string[] {
  return [
    ...globalThis.document.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
  ].map((row) => row.dataset.gridRowId ?? "");
}

function documentResultScroller(): HTMLElement {
  const scroller = globalThis.document.querySelector<HTMLElement>(
    "[data-artifact-list-results]"
  );
  if (!scroller) {
    throw new Error("Documents result scroller did not mount");
  }
  return scroller;
}

function keysetPage(
  items: ReturnType<typeof createMockDocument>[],
  hasMore: boolean,
  nextCursor?: string
) {
  return {
    items,
    total: 8,
    hasMore,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: 2,
      now: "2026-10-29T18:00:00.000Z",
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function stubDocumentResultGeometry(): () => void {
  const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight"
  );
  const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "scrollHeight"
  );
  Object.defineProperties(HTMLElement.prototype, {
    clientHeight: {
      configurable: true,
      get() {
        return this instanceof HTMLElement &&
          this.hasAttribute("data-artifact-list-results")
          ? 400
          : 0;
      },
    },
    scrollHeight: {
      configurable: true,
      get() {
        return this instanceof HTMLElement &&
          this.hasAttribute("data-artifact-list-results")
          ? this.querySelectorAll("[data-grid-row-id]").length * 200
          : 0;
      },
    },
  });
  return () => {
    restoreDescriptor(
      HTMLElement.prototype,
      "clientHeight",
      clientHeightDescriptor
    );
    restoreDescriptor(
      HTMLElement.prototype,
      "scrollHeight",
      scrollHeightDescriptor
    );
  };
}

function restoreDescriptor(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined
) {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    Reflect.deleteProperty(target, key);
  }
}
