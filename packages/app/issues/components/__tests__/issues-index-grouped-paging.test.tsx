// @vitest-environment jsdom

import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { IssuesIndexView } from "@repo/app/issues/components/issues-index-view";
import {
  ISSUE_STATUS_FACET_SERVER_ORDER,
  ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS,
  statusFacets,
} from "@repo/app/shared/components/generic-artifact-surface/testing/status-filter-facets";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  createIssuesGroupedPagingApi,
  ISSUES_GROUPING_COLUMNS_QUERY,
  ISSUES_GROUPINGS,
  unboundedRequests,
} from "@repo/app/test/mocks/issues-grouped-paging-api";
import { createMemoryRouteWrapper } from "@repo/app/test/mocks/route-wrapper";
import {
  openIssueStatusSubmenu,
  statusSubmenuRows,
} from "@repo/app/test/mocks/status-filter-submenu";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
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
    sortBy: null,
    sortDir: "asc",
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
    options: [25, 50, 100],
    pageSize: 25,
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

const GROUP_COUNT_PATTERN = /7,?384/;
const ROUTE_ORIGIN = "https://app.test";
const ISSUES_ROUTE = `/issues?${ISSUES_GROUPING_COLUMNS_QUERY}`;

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  api.current = createIssuesGroupedPagingApi();
  restoreWidth = stubContainerWidthPx(1440);
});

afterEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("ISS-13931 web Issues list grouped through the server-paged reader", () => {
  it.each(ISSUES_GROUPINGS)(
    "Groups → $column reads bounded keyset headers and cells, never the whole population",
    async ({ column, field }) => {
      render(<IssuesIndexView />, {
        wrapper: createMemoryRouteWrapper(ISSUES_ROUTE).wrapper,
      });
      await screen.findByText("Owned issue");
      const before = api.current?.requests.length ?? 0;

      fireEvent.pointerDown(screen.getByLabelText(`${column} column options`), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Group" }));

      await waitFor(() =>
        expect(
          api.current?.requests.some(
            (params) =>
              params.get("view") === ListPageView.Groups &&
              params.get("groupBy") === field
          )
        ).toBe(true)
      );
      await screen.findByText("Unassigned issue");
      expect(screen.getAllByText(GROUP_COUNT_PATTERN).length).toBeGreaterThan(
        0
      );
      const grouped = api.current?.requests.slice(before) ?? [];
      expect(
        grouped.every(
          (params) => params.get("pageMode") === ListPageMode.Keyset
        )
      ).toBe(true);
      expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
    },
    20_000
  );

  it.each(ISSUES_GROUPINGS)(
    "ISS-13965 Groups → $column survives a refresh: the remount from the URL reads keyset groups",
    async ({ column, field }) => {
      const first = createMemoryRouteWrapper(ISSUES_ROUTE);
      const { unmount } = render(<IssuesIndexView />, {
        wrapper: first.wrapper,
      });
      await screen.findByText("Owned issue");
      fireEvent.pointerDown(screen.getByLabelText(`${column} column options`), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(await screen.findByRole("menuitem", { name: "Group" }));
      await screen.findByText("Unassigned issue");
      const href = first.navigation.getCurrentHref();
      expect(new URL(href, ROUTE_ORIGIN).searchParams.has("group")).toBe(true);
      unmount();
      globalThis.window.history.replaceState({}, "", "/");

      api.current = createIssuesGroupedPagingApi();
      render(<IssuesIndexView />, {
        wrapper: createMemoryRouteWrapper(href).wrapper,
      });

      await waitFor(() =>
        expect(
          api.current?.requests.some(
            (params) =>
              params.get("view") === ListPageView.Groups &&
              params.get("pageMode") === ListPageMode.Keyset &&
              params.get("groupBy") === field
          )
        ).toBe(true)
      );
      await screen.findByText("Unassigned issue");
      expect(screen.getAllByText(GROUP_COUNT_PATTERN).length).toBeGreaterThan(
        0
      );
      expect(unboundedRequests(api.current?.requests ?? [])).toEqual([]);
    },
    20_000
  );
});

describe("ISS-14755 web Issues Status filter from the server's facet", () => {
  it("AC-1 AC-3 AC-4 lists each Status detail just after its own root, and the keyboard walks the menu in that order", async () => {
    api.current = createIssuesGroupedPagingApi(
      statusFacets(ISSUE_STATUS_FACET_SERVER_ORDER)
    );
    render(<IssuesIndexView />, {
      wrapper: createMemoryRouteWrapper(ISSUES_ROUTE).wrapper,
    });
    await screen.findByText("Owned issue");

    const { rowFor, rows, walkWithArrowDown } = statusSubmenuRows(
      await openIssueStatusSubmenu(LIST_TOOLBAR_FILTER_LABEL)
    );

    // Accessible (DOM) order, which is also the visual order of a menu.
    expect(rows).toEqual(ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS.map(rowFor));
    expect(await walkWithArrowDown()).toEqual(
      ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS.map(rowFor)
    );
  }, 20_000);
});
