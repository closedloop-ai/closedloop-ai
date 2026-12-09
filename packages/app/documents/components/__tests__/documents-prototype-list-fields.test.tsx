// @vitest-environment jsdom

import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import {
  DOCUMENTS_RETIRED_COLUMN_IDS,
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactSummary } from "@repo/app/artifacts/components/artifact-summary";
import { useReportedDocumentsKeysetState } from "@repo/app/documents/components/index/documents-keyset-paged-props";
import { documentsKeysetQuery } from "@repo/app/documents/lib/documents-keyset-query";
import { documentsKeysetSearchParams } from "@repo/app/documents/lib/documents-keyset-read";
import { DOCUMENTS_LIST_COMMENTS_TOOLTIP } from "@repo/app/documents/lib/documents-list-column-tooltips";
import {
  createDocumentsListFixtureServer,
  type DocumentsListFixtureServer,
} from "@repo/app/documents/test-fixtures/documents-list-fixture-server";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactListToolbar } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  LIST_TOOLBAR_FILTER_LABEL,
  LIST_TOOLBAR_SEARCH_LABEL,
} from "@repo/app/shared/components/list-toolbar-copy";
import { FeatureFlagged } from "@repo/app/shared/feature-flags/feature-flagged";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  ATTRIBUTED_SESSION_COST_LABEL,
  ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
} from "@repo/app/shared/lib/session-cost-labels";
import {
  OWN_RECORD_KEY_SUFFIX,
  ownRecordKey,
} from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { render as renderWithNav } from "@repo/app/shared/test-fixtures/render-with-nav";
import { createWrapper } from "@repo/app/shared/test-utils";
import type { FilterRangeGroup } from "@repo/design-system/components/ui/table-filters";
import { PRIORITY_LABELS } from "@repo/design-system/lib/priority-order";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  type ComponentProps,
  isValidElement,
  type ReactElement,
  useMemo,
} from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  controller: undefined as ArtifactListShellController | undefined,
  host: undefined as ArtifactListHostRendering | undefined,
  definitionsLoaded: true,
  definitionsError: false,
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: new Map(), isLoading: false }),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-linked-branches", () => ({
  useArtifactLinkedBranches: () => ({
    data: undefined,
    isFetching: false,
    hasSettledRead: () => false,
  }),
}));
vi.mock("../../hooks/use-favorite-artifact-ids", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../hooks/use-favorite-artifact-ids")
  >()),
  usePendingFavoriteArtifactIds: () => new Set<string>(),
}));
vi.mock("../../hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("../../hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock("../documents-prototype-custom-fields", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../documents-prototype-custom-fields")
  >()),
  useDocumentsPrototypeCustomFields: () => ({
    columns: [],
    definitionsLoaded: captured.definitionsLoaded,
    definitionsError: captured.definitionsError,
    fields: [],
    renderCell: () => undefined,
    renderDialog: () => null,
  }),
  documentCustomFieldCreationValues: () => ({}),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  () => ({
    GenericArtifactListView: ({
      controller,
      host,
    }: {
      controller: ArtifactListShellController;
      host: ArtifactListHostRendering;
    }) => {
      captured.controller = controller;
      captured.host = host;
      return null;
    },
  })
);

// ISS-12641: the toolbar hands its range facets to the champion range submenu
// (its `-v2` fork retired with gridview-adoption, ISS-14491 AC-8). The filter
// menu stays real and additionally renders that callback for one synthetic
// range group, so the sentinel below shows the toolbar's choice.
const SENTINEL_RANGE_GROUP: FilterRangeGroup = {
  kind: "range",
  id: "sentinel-range",
  label: "Sentinel range",
  onChange: () => undefined,
};
vi.mock(
  "@repo/design-system/components/ui/filter-popover",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/design-system/components/ui/filter-popover")
      >();
    function FilterPopoverWithRangeProbe(
      props: ComponentProps<typeof actual.FilterPopover>
    ) {
      return (
        <>
          <actual.FilterPopover {...props} />
          {props.renderRangeSubmenu?.(SENTINEL_RANGE_GROUP, "Clear")}
        </>
      );
    }
    return { ...actual, FilterPopover: FilterPopoverWithRangeProbe };
  }
);
vi.mock(
  "@repo/design-system/components/ui/filter-range-submenu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/design-system/components/ui/filter-range-submenu")
    >()),
    RangeSubmenu: () => <div data-testid="champion-range-submenu" />,
  })
);

const PROTOTYPE_ONLY_COLUMN_IDS = ["approval"];
const [RETIRED_TYPE_COLUMN_ID] = DOCUMENTS_RETIRED_COLUMN_IDS;
const FAVORITE_TRACK = /^36px /;
const ADD_FILTER_BUTTON = /^Add filter$/;
const TYPE_MENU_ITEM = /^Type/;
const OWNER_MENU_ITEM = /^Owner/;
const STATUS_BUTTON = /Drafting$/;
const PAGED_SERVER_TOTAL = 137;
const UNKNOWN_PRIORITY: string = "EXTREME";
const ISSUE_DOCUMENT_FIELDS = {
  type: DocumentType.Feature,
  slug: "ISS-1",
  status: IssueStatus.Backlog,
};

function mountController(
  issue = false,
  enabledFlags: readonly string[] = [],
  storageKey: string | null = null,
  onKeysetStateChange?: ArtifactListProps["onKeysetStateChange"],
  pagedSource?: ArtifactListProps["pagedSource"],
  documents?: ArtifactListProps["documents"],
  nestedRows = false
): ArtifactListShellController {
  const overrides = issue ? ISSUE_DOCUMENT_FIELDS : {};
  const rows = documents ?? [
    createMockDocument({ id: "document-1", ...overrides }),
  ];
  return mountInListProviders(
    enabledFlags,
    <ArtifactList
      artifactKind={issue ? ArtifactKind.Issue : ArtifactKind.Document}
      documents={rows}
      editHandlers={{}}
      isError={false}
      isFetching={false}
      isLoading={false}
      nestedRows={nestedRows}
      onKeysetStateChange={onKeysetStateChange}
      pagedSource={pagedSource}
      refetch={vi.fn()}
      searchParams={{}}
      setScrollContainer={vi.fn()}
      sortPersistenceKey={null}
      storageKey={storageKey}
    />
  );
}

function mountInListProviders(
  enabledFlags: readonly string[],
  list: ReactElement
): ArtifactListShellController {
  const { location } = globalThis.window;
  const navigation = createMemoryNavigation({
    initialPath: `${location.pathname}${location.search}`,
  });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        {list}
      </FeatureFlagAdapterProvider>
    </NavigationProvider>,
    { wrapper: createWrapper() }
  );
  if (!captured.controller) {
    throw new Error("GenericArtifactListView was not rendered");
  }
  return captured.controller;
}

beforeEach(() => {
  captured.controller = undefined;
  captured.host = undefined;
  captured.definitionsLoaded = true;
  captured.definitionsError = false;
  localStorage.clear();

  window.history.replaceState({}, "", "/");
});

describe("documents universal list offered fields", () => {
  it("keeps Documents outside the Project-only compact tree/card opt-in", () => {
    mountController();
    expect(captured.host?.compactTreeLead).toBeUndefined();
  });

  it("uses the compact editable status control in the narrow production lead", () => {
    const controller = mountController();
    const artifact = controller.artifacts[0];
    if (!(artifact && captured.host?.renderLead)) {
      throw new Error("Document lead was not configured");
    }

    renderWithNav(
      <div>{captured.host.renderLead(artifact, { isNarrowList: true })}</div>
    );

    expect(screen.getByRole("button", { name: STATUS_BUTTON })).toHaveClass(
      "h-7",
      "w-7"
    );
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("link")).toHaveClass("flex-1");
    expect(screen.getByText(artifact.title)).toHaveClass(
      "min-w-8",
      "grow",
      "truncate"
    );
  });

  it("offers no column without a backing field on a Document", () => {
    const ids = mountController().configuredColumns.map((column) => column.id);
    for (const id of PROTOTYPE_ONLY_COLUMN_IDS) {
      expect(ids).not.toContain(id);
    }
  });

  it("offers no Type column, filter or grouping", () => {
    const controller = mountController();
    for (const ids of [
      controller.configuredColumns.map((column) => column.id),
      controller.extensionColumns.map((column) => column.id),
      controller.columnFilterGroups.map((group) => group.id),
    ]) {
      expect(ids).not.toContain(RETIRED_TYPE_COLUMN_ID);
    }
    expect(
      controller.configuredColumns.map((column) => column.label)
    ).not.toContain(controller.filterViewModel.labels?.priority);
  });

  it("drops a linked Type column, grouping, sort and filter", () => {
    window.history.replaceState(
      {},
      "",
      `/documents?columns=owner,${RETIRED_TYPE_COLUMN_ID}&group=${RETIRED_TYPE_COLUMN_ID}&sort=${RETIRED_TYPE_COLUMN_ID}&direction=desc&extensionFilters=${encodeURIComponent(
        JSON.stringify({
          [RETIRED_TYPE_COLUMN_ID]: { selectedValues: ["PRD"] },
        })
      )}`
    );
    try {
      const controller = mountController();
      expect(controller.visibleColumnIds.has(RETIRED_TYPE_COLUMN_ID)).toBe(
        false
      );
      expect(controller.visibleColumnIds.has("owner")).toBe(true);
      expect(controller.groupBy).toBe("none");
      expect(controller.sortActive).toBe(false);
      expect(controller.extensionFilters).toEqual({});
      expect(controller.filtersActive).toBe(false);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("AC-006 AC-007 opens an Issue-era link keeping its Project column and its Priority column, filter, sort and group", () => {
    const query = new URLSearchParams({
      range: "all",
      kinds: ArtifactKind.Issue,
      statuses: `${ARTIFACT_STATUS_DETAIL.IssueTriage},${ARTIFACT_STATUS_DETAIL.DocumentDrafting}`,
      columns: "owner,status,project,priority,custom-issue-only",
      group: "priority",
      subgroup: "project",
      sort: "priority",
      direction: "desc",
      extensionFilters: JSON.stringify({
        priority: { selectedValues: [Priority.Medium] },
        "custom-issue-only": { selectedValues: ["issue-value"] },
      }),
    });
    window.history.replaceState({}, "", `/documents?${query}`);

    const controller = mountController();
    expect(controller.filters.kinds).toEqual([]);
    expect(controller.filters.statuses).toEqual([
      ARTIFACT_STATUS_DETAIL.DocumentDrafting,
    ]);
    expect([...controller.visibleColumnIds].sort()).toEqual([
      "owner",
      ISSUE_PRIORITY_COLUMN_ID,
      ISSUE_PROJECT_COLUMN_ID,
      "status",
    ]);
    expect(controller.groupBy).toBe(ISSUE_PRIORITY_COLUMN_ID);
    expect(controller.secondaryGroupBy).toBe("none");
    expect(controller.sortActive).toBe(true);
    expect(controller.sortBy).toBe(ISSUE_PRIORITY_COLUMN_ID);
    expect(controller.extensionFilters).toEqual({
      [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [Priority.Medium] },
    });
    expect(
      controller.displayedArtifacts.map((artifact) => artifact.id)
    ).toEqual(["document-1"]);
  });

  it.each([
    ["while definitions load", false],
    ["when definitions error", true],
  ] as const)(
    "AC-006 AC-007 preserves a linked Document custom-field filter %s",
    (_state, definitionsError) => {
      captured.definitionsLoaded = false;
      captured.definitionsError = definitionsError;
      const columnId = "custom-linked-document-field";
      const extensionFilters = {
        [columnId]: { selectedValues: ["Review"] },
      };
      const query = new URLSearchParams({
        columns: `owner,${columnId}`,
        extensionFilters: JSON.stringify(extensionFilters),
        group: columnId,
        sort: columnId,
      });
      window.history.replaceState({}, "", `/documents?${query}`);

      const onKeysetStateChange = vi.fn();
      const controller = mountController(false, [], null, onKeysetStateChange);
      expect(controller.extensionFilters).toEqual(extensionFilters);
      expect(controller.visibleColumnIds.has(columnId)).toBe(true);
      expect(controller.groupBy).toBe(columnId);
      expect(controller.sortBy).toBe(columnId);
      expect(onKeysetStateChange).toHaveBeenCalledWith(
        expect.objectContaining({ extensionFilters })
      );
      expect(
        new URLSearchParams(window.location.search).get("extensionFilters")
      ).toBe(JSON.stringify(extensionFilters));
    }
  );

  it("AC-006 AC-007 applies an Issue-era saved view keeping its Priority choices and Document settings", () => {
    const baseline = mountController().savedViews[0];
    if (!baseline) {
      throw new Error("Expected default saved view");
    }
    cleanup();
    window.history.replaceState({}, "", "/documents");

    localStorage.setItem(
      ownRecordKey(`${ARTIFACT_LIST_DOCUMENTS_VIEW.keyPrefix}documents`),
      JSON.stringify({
        savedViews: [
          {
            ...baseline,
            id: "issue-era",
            state: {
              ...baseline.state,
              dateRange: "all",
              columnIds: ["owner", "status", "priority"],
              filters: {
                ...baseline.state.filters,
                kinds: [ArtifactKind.Issue],
                statuses: [
                  ARTIFACT_STATUS_DETAIL.IssueTriage,
                  ARTIFACT_STATUS_DETAIL.DocumentDrafting,
                ],
              },
              extensionFilters: {
                priority: { selectedValues: [Priority.Medium] },
              },
              groupBy: "priority",
              secondaryGroupBy: "project",
              sortActive: true,
              sortBy: "priority",
            },
          },
        ],
      })
    );

    const controller = mountController(false, [], "documents");
    act(() => controller.applySavedView("issue-era"));
    const applied = captured.controller;
    expect(applied?.filters.kinds).toEqual([]);
    expect(applied?.filters.statuses).toEqual([
      ARTIFACT_STATUS_DETAIL.DocumentDrafting,
    ]);
    expect(applied?.visibleColumnIds.has("owner")).toBe(true);
    expect(applied?.visibleColumnIds.has("status")).toBe(true);
    expect(applied?.visibleColumnIds.has(ISSUE_PRIORITY_COLUMN_ID)).toBe(true);
    expect(applied?.extensionFilters).toEqual({
      [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [Priority.Medium] },
    });
    expect(applied?.groupBy).toBe(ISSUE_PRIORITY_COLUMN_ID);
    expect(applied?.secondaryGroupBy).toBe("none");
    expect(applied?.sortActive).toBe(true);
    expect(applied?.sortBy).toBe(ISSUE_PRIORITY_COLUMN_ID);
    expect(applied?.displayedArtifacts.map((artifact) => artifact.id)).toEqual([
      "document-1",
    ]);
  });

  it("offers no Add field control on Documents, and keeps it on Issues", () => {
    expect(mountController().showAddFieldButton).toBe(false);
    cleanup();
    expect(mountController(true).showAddFieldButton).toBe(true);
  });

  it("gives the Comments header DI-04's tooltip and every other header none", () => {
    const tooltips = new Map(
      mountController().gridColumns.map((column) => [column.id, column.tooltip])
    );
    expect(tooltips.get("comments")).toBe(DOCUMENTS_LIST_COMMENTS_TOOLTIP);
    for (const [id, tooltip] of tooltips) {
      if (id !== "comments") {
        expect(tooltip, id).toBeUndefined();
      }
    }
  });

  it("summarizes Documents with the flagged five-card summary band", () => {
    mountController(false, [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]);
    const summary = captured.host?.summary;
    if (!isValidElement<ComponentProps<typeof FeatureFlagged>>(summary)) {
      throw new Error("ArtifactList rendered no summary");
    }
    expect(summary.type).toBe(FeatureFlagged);
    expect(summary.props.flag).toBe(ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY);
    const band = summary.props.children;
    expect(isValidElement(band) && band.type).toBe(ArtifactSummary);
    expect(
      isValidElement<ComponentProps<typeof ArtifactSummary>>(band) &&
        band.props.artifactKind
    ).toBe(ArtifactKind.Document);
  });

  it("hands the summary band the paged list's server total", () => {
    mountController(
      false,
      [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
      null,
      undefined,
      {
        rows: [],
        total: PAGED_SERVER_TOTAL,
        hasData: true,
        hasMore: true,
        loadedVersion: 1,
        isLoading: false,
        isFetching: false,
        isFetchingNextPage: false,
        isError: false,
        loadMore: vi.fn(),
        refetch: vi.fn(),
        queryIdentity: ["documents-paged-total"],
        restoreKey: null,
        loadingLabel: "",
        batchColumns: [],
      }
    );
    const summary = captured.host?.summary;
    if (!isValidElement<ComponentProps<typeof FeatureFlagged>>(summary)) {
      throw new Error("ArtifactList rendered no summary");
    }
    const band = summary.props.children;
    if (!isValidElement<ComponentProps<typeof ArtifactSummary>>(band)) {
      throw new Error("The summary band is not an ArtifactSummary");
    }
    expect(band.props.listTotal).toBe(PAGED_SERVER_TOTAL);
  });

  it("withholds the artifact-kind Type facet from the filter menu", () => {
    expect(mountController().filterViewModel.hidePriority).toBe(true);
  });

  it("withholds the artifact-kind Type facet from the active-filter bar's add menu", () => {
    const controller = mountController();
    render(
      <ArtifactListToolbar
        controller={{ ...controller, filtersActive: true }}
      />
    );
    fireEvent.pointerDown(
      screen.getByRole("button", { name: ADD_FILTER_BUTTON }),
      { button: 0, ctrlKey: false }
    );
    const menu = screen.getByRole("menu");
    expect(
      within(menu).getByRole("menuitem", { name: OWNER_MENU_ITEM })
    ).toBeInTheDocument();

    expect(controller.filterViewModel.labels?.priority).toMatch(TYPE_MENU_ITEM);
    expect(
      within(menu).queryAllByRole("menuitem", { name: TYPE_MENU_ITEM })
    ).toHaveLength(0);
  }, 30_000);
});

describe("ISS-13913 Documents Priority column, sort, filter and grouping", () => {
  const priorityDocuments = (
    [
      ["document-low", Priority.Low],
      ["document-none", null],
      ["document-unknown", UNKNOWN_PRIORITY],
      ["document-high", Priority.High],
    ] as const
  ).map(([id, priority]) =>
    createMockDocument({ id, priority: priority as Priority | null })
  );
  const mountWithLink = (query: Record<string, string>) => {
    window.history.replaceState(
      {},
      "",
      `/documents?${new URLSearchParams({ range: "all", ...query })}`
    );
    return mountController(
      false,
      [],
      null,
      undefined,
      undefined,
      priorityDocuments
    );
  };

  it("AC-001 AC-D03 offers Priority to the Columns, Sort, Filter and Group menus, off by default", () => {
    const controller = mountController();
    expect(
      controller.configuredColumns.find(
        (column) => column.id === ISSUE_PRIORITY_COLUMN_ID
      )
    ).toMatchObject({ sortable: true, filterable: true, groupable: true });
    expect(controller.columnFilterGroups.map((group) => group.id)).toContain(
      ISSUE_PRIORITY_COLUMN_ID
    );
    expect(controller.visibleColumnIds.has(ISSUE_PRIORITY_COLUMN_ID)).toBe(
      false
    );
    const ids = controller.configuredColumns.map((column) => column.id);
    for (const retired of ["kind", "type"]) {
      expect(ids).not.toContain(retired);
    }
  });

  it("AC-002 AC-005 groups the rows it holds by priority, unset in the no-value group and an unknown value by its own word", () => {
    const controller = mountWithLink({ group: ISSUE_PRIORITY_COLUMN_ID });
    expect(
      controller.groupedArtifacts
        ?.map((group) => [
          group.key,
          group.label,
          group.items.map((artifact) => artifact.id),
        ])
        .sort()
    ).toEqual([
      [UNKNOWN_PRIORITY, UNKNOWN_PRIORITY, ["document-unknown"]],
      [Priority.High, PRIORITY_LABELS.HIGH, ["document-high"]],
      [Priority.Low, PRIORITY_LABELS.LOW, ["document-low"]],
      [ARTIFACT_GROUP_NO_VALUE, ARTIFACT_GROUP_NO_VALUE, ["document-none"]],
    ]);
  });

  it("restores a remembered Priority column, Priority sort, and a saved view's Priority filter", () => {
    const [baseline] = mountController().savedViews;
    if (!baseline) {
      throw new Error("Expected default saved view");
    }
    cleanup();
    localStorage.setItem(
      `artifact-list:${VIEW_KEY}${OWN_RECORD_KEY_SUFFIX}`,
      JSON.stringify({
        columns: ["owner", ISSUE_PRIORITY_COLUMN_ID],
        savedViews: [
          {
            ...baseline,
            id: "high-only",
            state: {
              ...baseline.state,
              dateRange: "all",
              extensionFilters: {
                [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [Priority.High] },
              },
            },
          },
        ],
      })
    );
    localStorage.setItem(
      `${SORT_KEY}${OWN_RECORD_KEY_SUFFIX}`,
      JSON.stringify({
        sort: { column: ISSUE_PRIORITY_COLUMN_ID, direction: "asc" },
      })
    );
    window.history.replaceState({}, "", "/documents?range=all");

    const server = createDocumentsListFixtureServer(priorityDocuments);
    const controller = mountServerPaged(server, VIEW_KEY, SORT_KEY);
    expect(controller.visibleColumnIds.has(ISSUE_PRIORITY_COLUMN_ID)).toBe(
      true
    );
    expect(sentExpression(server).sorts).toEqual([
      { field: DocumentListField.Priority, direction: ListSortDirection.Asc },
    ]);
    expect(
      controller.displayedArtifacts.map((artifact) => artifact.id).slice(0, 2)
    ).toEqual(["document-high", "document-low"]);

    act(() => controller.applySavedView("high-only"));
    expect(sentExpression(server).filters).toEqual([
      expect.objectContaining({
        field: DocumentListField.Priority,
        operator: ListFilterOperator.IsAnyOf,
        values: [Priority.High],
      }),
    ]);
    expect(
      captured.controller?.displayedArtifacts.map((artifact) => artifact.id)
    ).toEqual(["document-high"]);
  });
});

function sentExpression(server: DocumentsListFixtureServer) {
  const sent = server.requests.at(-1)?.get(LIST_QUERY_EXPRESSION_PARAM);
  if (!sent) {
    throw new Error("The list sent no keyset request");
  }
  return JSON.parse(sent);
}

function ServerPagedDocumentsList({
  server,
  sortPersistenceKey,
  storageKey,
}: {
  server: DocumentsListFixtureServer;
  sortPersistenceKey: string;
  storageKey: string;
}) {
  const [keysetState, reportKeysetState] = useReportedDocumentsKeysetState();
  const page = useMemo(
    () =>
      keysetState === undefined
        ? undefined
        : server.readKeysetPage(
            documentsKeysetSearchParams({
              scope: {},
              expression: documentsKeysetQuery(
                keysetState,
                new Date("2026-11-18T00:00:00.000Z")
              ).expression,
              limit: 25,
            })
          ),
    [keysetState, server]
  );
  return (
    <ArtifactList
      artifactKind={ArtifactKind.Document}
      documents={[]}
      editHandlers={{}}
      isError={false}
      isFetching={false}
      isLoading={false}
      onKeysetStateChange={reportKeysetState}
      pagedSource={{
        rows: page?.items ?? [],
        total: page?.total ?? null,
        hasData: page !== undefined,
        hasMore: false,
        loadedVersion: 1,
        isLoading: false,
        isFetching: false,
        isFetchingNextPage: false,
        isError: false,
        loadMore: vi.fn(),
        refetch: vi.fn(),
        queryIdentity: ["documents-priority-restore", page],
        restoreKey: null,
        loadingLabel: "",
        batchColumns: [],
      }}
      refetch={vi.fn()}
      searchParams={{}}
      setScrollContainer={vi.fn()}
      sortPersistenceKey={sortPersistenceKey}
      storageKey={storageKey}
    />
  );
}

function mountServerPaged(
  server: DocumentsListFixtureServer,
  storageKey: string,
  sortPersistenceKey: string
): ArtifactListShellController {
  return mountInListProviders(
    [],
    <ServerPagedDocumentsList
      server={server}
      sortPersistenceKey={sortPersistenceKey}
      storageKey={storageKey}
    />
  );
}

const VIEW_KEY = "documents-priority";
const SORT_KEY = "table:sort:documents-priority";

describe("Issue specialization of the Documents list", () => {
  it("AC-004 retains Issue-only Project and Priority columns and capabilities", () => {
    const columns = mountController(true).configuredColumns;
    for (const id of [ISSUE_PROJECT_COLUMN_ID, ISSUE_PRIORITY_COLUMN_ID]) {
      expect(columns.find((column) => column.id === id)).toMatchObject({
        filterable: true,
        sortable: true,
        groupable: true,
      });
    }
  });
  it("defaults to all time, uses Issue status authority, and prunes prototype enumerations", () => {
    const controller = mountController(true);
    expect(controller.dateDimension).toMatchObject({
      present: true,
      range: "all",
    });
    const ids = controller.configuredColumns.map((column) => column.id);
    expect(ids).toContain(ISSUE_PRIORITY_COLUMN_ID);
    expect(ids).toContain(ISSUE_PROJECT_COLUMN_ID);
    expect(ids).toContain("collaborators");
    expect(controller.columnLayout.gridTemplateColumns).toMatch(FAVORITE_TRACK);
    expect(controller.inlineCreate).toMatchObject({
      enabled: true,
      label: "Add issue",
    });
    for (const id of ["sprint", "estimate", "dependencies", "document-type"]) {
      expect(ids).not.toContain(id);
    }
    expect(controller.artifacts[0]).toMatchObject({
      kind: ArtifactKind.Issue,
      statusRaw: IssueStatus.Backlog,
    });
    expect(
      controller.summaryMetricDefinitions.map((metric) => metric.label)
    ).toEqual([
      "Issues",
      ATTRIBUTED_SESSION_COST_LABEL,
      ATTRIBUTED_SESSION_COST_PER_ARTIFACT_LABEL,
      "Produced by sessions",
      "Updated this week",
    ]);
  });
});

describe("Issues list header tooltips", () => {
  it("keeps approved Owner and Related Sessions copy without placeholders", () => {
    for (const column of mountController(true).gridColumns) {
      if (column.id === "owner") {
        expect(column.tooltip).toBe(
          "The single accountable owner. Distinct from collaborators and contributors."
        );
      } else if (column.id === "relatedSessions") {
        expect(column.tooltip).toBe(
          "Read-only sessions that wrote to this artifact or commented on it. Select a session to open its latest interaction in the Sessions trace."
        );
      } else {
        expect(column.tooltip, column.id).toBeUndefined();
      }
    }
  });
});

describe("ISS-12641 the artifact list toolbar's range submenu", () => {
  it("renders the champion range submenu", () => {
    const controller = mountController();
    cleanup();
    render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <ArtifactListToolbar controller={controller} />
      </FeatureFlagAdapterProvider>
    );
    expect(screen.getByTestId("champion-range-submenu")).toBeInTheDocument();
  });
});

describe("ISS-13035 the shared toolbar on Documents and Issues", () => {
  it.each([
    ["Documents", false],
    ["Issues", true],
  ])("GV-TOOLBAR-2 %s hands the shell a shared toolbar", (_name, issue) => {
    mountController(issue);
    expect(captured.host?.renderSharedToolbar).toBeTypeOf("function");
  });

  it.each([
    ["Documents", false],
    ["Issues", true],
  ])("GV-TOOLBAR-3 %s renders no search box", (_name, issue) => {
    const flags: string[] = [];
    const controller = mountController(issue, flags);
    const host = captured.host;
    cleanup();
    const shell = { ...controller, host };
    render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: flags })}
      >
        {host?.renderSharedToolbar ? (
          host.renderSharedToolbar(shell)
        ) : (
          <ArtifactListToolbar controller={shell} />
        )}
      </FeatureFlagAdapterProvider>
    );
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL }).length
    ).toBeGreaterThan(0);
  });
});
