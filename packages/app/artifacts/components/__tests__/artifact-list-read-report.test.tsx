// @vitest-environment jsdom

import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import type * as FacetLabelsModule from "@repo/app/documents/hooks/use-documents-keyset-facet-labels";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StubGroupReader, stubReaderCellIds } from "./stub-group-reader";

const captured = vi.hoisted(() => {
  const facetLabelFacets: unknown[] = [];
  const summaryReadErrors: boolean[] = [];
  return {
    controller: undefined as ArtifactListShellController | undefined,
    host: undefined as ArtifactListHostRendering | undefined,
    collaboratorReads: [] as { enabled?: boolean }[],
    renderRealShell: false,
    sort: { sortBy: null as string | null, sortDir: "asc" },
    enabledFlags: new Set<string>(),
    facetLabelFacets,
    summaryReadErrors,
  };
});
vi.mock(
  "@repo/app/documents/hooks/use-documents-keyset-facet-labels",
  async (importOriginal) => {
    const actual = await importOriginal<typeof FacetLabelsModule>();
    return {
      ...actual,
      useDocumentsKeysetFacetLabels: (
        input: Parameters<typeof actual.useDocumentsKeysetFacetLabels>[0]
      ) => {
        captured.facetLabelFacets.push(input.facets);
        return actual.useDocumentsKeysetFacetLabels(input);
      },
    };
  }
);
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/feature-flags/use-feature-flag-enabled")
    >()),
    useFeatureFlagEnabled: (key: string) => captured.enabledFlags.has(key),
    useFeatureFlagEnabledOptional: (key: string) =>
      captured.enabledFlags.has(key),
  })
);
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: (options: { enabled?: boolean }) => {
    captured.collaboratorReads.push(options);
    return {
      data: new Map([
        [
          "issue-1",
          {
            collaborators: {
              availability: BranchIdentityAvailability.Complete,
              people: [],
              sources: {},
            },
            commentCount: 4,
          },
        ],
        [
          "issue-2",
          {
            collaborators: {
              availability: BranchIdentityAvailability.Complete,
              people: [],
              sources: {},
            },
            commentCount: 0,
          },
        ],
        [
          "doc-first",
          {
            collaborators: {
              availability: BranchIdentityAvailability.Complete,
              people: [],
              sources: {},
            },
            commentCount: 7,
          },
        ],
      ]),
      isLoading: false,
    };
  },
}));
const favoritesRead = vi.hoisted(() => ({ isPending: false }));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: favoritesRead.isPending ? undefined : [],
    isPending: favoritesRead.isPending,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useIsFavoriteArtifact: () => false,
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
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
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
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: (props: { readError: boolean }) => {
    captured.summaryReadErrors.push(props.readError);
    return <div data-testid="artifact-summary" />;
  },
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/components/documents-prototype-custom-fields")
    >()),
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    ...captured.sort,
    setSort: vi.fn(),
    clearSort: vi.fn(),
  }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells")
      >();
    return {
      ...actual,
      GenericArtifactListView: (props: {
        controller: ArtifactListShellController;
        host: ArtifactListHostRendering;
      }) => {
        captured.controller = props.controller;
        captured.host = props.host;
        if (captured.renderRealShell) {
          return <actual.GenericArtifactListView {...props} />;
        }
        const firstArtifact = props.controller.artifacts[0];
        return (
          <>
            {props.host.summary}
            <div data-testid="narrow-production-lead">
              {firstArtifact
                ? props.host.renderLead?.(firstArtifact, { isNarrowList: true })
                : null}
            </div>
          </>
        );
      },
    };
  }
);

const SERVER_FACET_OWNER_ID = "0f8e7d6c-5b4a-4392-8170-6e5d4c3b2a19";

function mountServerPaged(
  editHandlers: ArtifactListProps["editHandlers"] = {},
  kind: ArtifactListProps["artifactKind"] = ArtifactKind.Issue,
  facets?: ArtifactListProps["facets"],
  facetsPending?: boolean,
  onFilterSurfaceOpenChange?: (open: boolean) => void
) {
  const navigation = createMemoryNavigation({
    initialPath: "/org/artifacts",
    orgSlug: "org",
  });
  render(
    <NavigationProvider adapter={navigation.adapter}>
      <ArtifactList
        artifactKind={kind}
        documents={[
          createMockDocument({
            id: "issue-1",
            type: DocumentType.Feature,
            status: IssueStatus.Backlog,
          }),
        ]}
        editHandlers={editHandlers}
        facets={facets}
        facetsPending={facetsPending}
        isError={false}
        isFetching={false}
        isLoading={false}
        onFilterSurfaceOpenChange={onFilterSurfaceOpenChange}
        refetch={vi.fn()}
        searchParams={{}}
        setScrollContainer={vi.fn()}
        sortPersistenceKey={null}
        storageKey={null}
      />
    </NavigationProvider>,
    { wrapper: AppCoreStoryProviders }
  );
}

beforeEach(() => {
  favoritesRead.isPending = false;
  captured.controller = undefined;
  captured.host = undefined;
  captured.renderRealShell = false;
  captured.sort = { sortBy: null, sortDir: "asc" };
  captured.enabledFlags = new Set();
  captured.facetLabelFacets = [];
  captured.summaryReadErrors = [];
  stubReaderCellIds.length = 0;
});

describe("ArtifactList read report", () => {
  it("keeps the compact document status editable before its narrow title", async () => {
    const user = userEvent.setup();
    const onUpdateStatus = vi.fn();
    mountServerPaged({ onUpdateStatus });
    const lead = screen.getByTestId("narrow-production-lead");
    const status = lead.querySelector("[data-slot='status-icon']");
    const title = within(lead).getByText("Test Artifact");

    expect(captured.host?.renderLead).toBeDefined();
    expect(status).not.toBeNull();
    expect(
      status?.compareDocumentPosition(title) ?? Node.DOCUMENT_POSITION_PRECEDING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const trigger = status?.closest("button");
    expect(trigger).toHaveClass("h-7", "w-7");
    if (!trigger) {
      throw new Error("Missing narrow status trigger");
    }
    await user.click(trigger);
    await user.click(
      await screen.findByRole("menuitem", {
        name: ARTIFACT_STATUS_DISPLAY_LABELS[
          DISPLAYED_ARTIFACT_STATUS.InReview
        ],
      })
    );
    expect(onUpdateStatus).toHaveBeenCalledExactlyOnceWith(
      "issue-1",
      IssueStatus.InReview,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("hands the shared star an unread favorites list as unavailable, not empty", () => {
    favoritesRead.isPending = true;
    mountServerPaged();
    expect(captured.controller?.favoritesUnavailable).toBe(true);
    expect(captured.controller?.favoriteArtifactIds.size).toBe(0);
    expect(captured.controller?.pendingFavoriteArtifactIds?.size).toBe(0);
  });

  it("hands the shared star a settled favorites list as available", () => {
    mountServerPaged();
    expect(captured.controller?.favoritesUnavailable).toBe(false);
  });

  it("ISS-13707 D1 fills the filter menu from a server-paged host's facets when it has no paged source", () => {
    const facets = {
      [DocumentListField.Owner]: {
        availability: BranchListFacetAvailability.Complete,
        options: [{ value: SERVER_FACET_OWNER_ID, count: 4242 }],
      },
    };
    mountServerPaged({}, ArtifactKind.Issue, facets);
    expect(captured.facetLabelFacets.at(-1)).toBe(facets);
    expect(captured.controller?.filterViewModel.teamMembers).toEqual([
      expect.objectContaining({ id: SERVER_FACET_OWNER_ID, count: 4242 }),
    ]);
  });

  it.each([
    [false, true],
    [true, false],
  ])(
    "ISS-13707 E1 with facets pending %s, the filter menu counts the loaded rows: %s",
    (facetsPending, countsRows) => {
      mountServerPaged({}, ArtifactKind.Issue, undefined, facetsPending);
      const counted = (
        captured.controller?.filterViewModel.statusOptions ?? []
      ).some((option) => (option.count ?? 0) > 0);
      expect(counted).toBe(countsRows);
      const headerStatus = captured.controller?.columnFilterGroups.find(
        (group) => group.id === "status"
      );
      const headerCounted =
        headerStatus?.kind !== "range" &&
        (headerStatus?.options ?? []).some((option) => (option.count ?? 0) > 0);
      expect(headerCounted).toBe(countsRows);
    }
  );

  it("ISS-13707 R1 shows no notice while the facets are pending or failed, leaving the summary's read alone", () => {
    captured.enabledFlags = new Set([ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]);
    mountServerPaged({}, ArtifactKind.Issue, undefined, true);
    expect(captured.host?.resultsNotice).toBeNull();
    expect(captured.summaryReadErrors.length).toBeGreaterThan(0);
    expect(captured.summaryReadErrors.every((readError) => !readError)).toBe(
      true
    );
  });

  it("ISS-13707 R2 reports the toolbar filter menu opening as a filter surface", () => {
    const onFilterSurfaceOpenChange = vi.fn();
    mountServerPaged(
      {},
      ArtifactKind.Issue,
      undefined,
      false,
      onFilterSurfaceOpenChange
    );
    expect(onFilterSurfaceOpenChange).toHaveBeenLastCalledWith(false);
    act(() => captured.controller?.setFilterMenuOpen(true));
    expect(onFilterSurfaceOpenChange).toHaveBeenLastCalledWith(true);
  });

  it("ISS-13707 R2 reports a column-header Filter submenu opening and closing as a filter surface", () => {
    const onFilterSurfaceOpenChange = vi.fn();
    mountServerPaged(
      {},
      ArtifactKind.Issue,
      undefined,
      false,
      onFilterSurfaceOpenChange
    );
    expect(onFilterSurfaceOpenChange).toHaveBeenLastCalledWith(false);
    act(() => captured.host?.onColumnFilterOpenChange?.(true));
    expect(onFilterSurfaceOpenChange).toHaveBeenLastCalledWith(true);
    act(() => captured.host?.onColumnFilterOpenChange?.(false));
    expect(onFilterSurfaceOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("clears selected ids when an emptied read replaces the grid", () => {
    captured.renderRealShell = true;
    const document = createMockDocument({
      id: "issue-1",
      type: DocumentType.Feature,
      status: IssueStatus.Backlog,
    });
    const props = {
      artifactKind: ArtifactKind.Issue,
      editHandlers: {},
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
      searchParams: {},
      setScrollContainer: vi.fn(),
      sortPersistenceKey: null,
      storageKey: null,
    } satisfies Omit<ArtifactListProps, "documents">;
    const rendered = render(
      <ArtifactList {...props} documents={[document]} />,
      {
        wrapper: AppCoreStoryProviders,
      }
    );
    const cell = rendered.container.querySelector<HTMLElement>(
      '[data-grid-row-id="issue-1"] [data-column-id="updated"]'
    );
    if (!cell) {
      throw new Error("Expected the real Artifact List row");
    }
    fireEvent.click(cell);
    expect(artifactRow(document.id)).toHaveAttribute("aria-selected", "true");

    rendered.rerender(<ArtifactList {...props} documents={[]} />);
    expect(
      rendered.container.querySelector('[data-grid-row-id="issue-1"]')
    ).toBeNull();
    expect(
      screen.getByRole("status", { name: "No artifacts selected" })
    ).toBeInTheDocument();

    rendered.rerender(<ArtifactList {...props} documents={[document]} />);

    expect(artifactRow(document.id)).toHaveAttribute("aria-selected", "false");
  });
});

function artifactRow(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected Artifact List row ${id}`);
  }
  return row;
}

describe("ArtifactList summary row flag", () => {
  const BANDS = [
    [ArtifactKind.Issue, "artifact-summary"],
    [ArtifactKind.Document, "artifact-summary"],
  ] as const;

  it.each(BANDS)("renders no %s band while the flag is off", (kind) => {
    mountServerPaged({}, kind);
    expect(screen.queryByTestId("artifact-summary")).toBeNull();
  });

  it.each(BANDS)(
    "renders the %s band once the flag is on",
    async (kind, testId) => {
      captured.enabledFlags = new Set([ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]);
      mountServerPaged({}, kind);
      expect(await screen.findByTestId(testId)).toBeTruthy();
    }
  );
});

describe("ISS-13526 grouped reader wiring", () => {
  it("AC-003: appends a stub group's next page with loaded rows and column values, then remounts for a new identity", async () => {
    captured.renderRealShell = true;
    const first = createMockDocument({
      id: "doc-first",
      title: "First grouped row",
      latestVersion: 17,
    });
    const next = createMockDocument({
      id: "doc-next",
      title: "Next grouped row",
      latestVersion: 18,
    });
    const replacement = createMockDocument({
      id: "doc-replacement",
      title: "Replacement grouped row",
      latestVersion: 19,
    });
    const navigation = createMemoryNavigation({
      initialPath: "/org/documents",
      orgSlug: "org",
    });
    const source = (
      filter: string,
      groupsReady = true
    ): PagedListSource<DocumentWithProject, { filter: string }> => ({
      queryIdentity: ["org-1", filter],
      restoreKey: null,
      loadingLabel: "Loading documents…",
      rows: [],
      total: filter === "first" ? 2 : 1,
      hasData: true,
      hasMore: false,
      loadedVersion: 1,
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      isError: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      groups: groupsReady
        ? [
            { key: null, count: filter === "first" ? 2 : 1 },
            { key: "ineligible", count: 0 },
          ]
        : undefined,
      groupRequest: { filter },
      batchColumns: [{ id: "interactions", columnIds: ["comments"] }],
    });
    const props = {
      documents: [],
      editHandlers: {},
      groupReader: StubGroupReader,
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: vi.fn(),
      searchParams: {},
      setScrollContainer: vi.fn(),
      sortPersistenceKey: null,
      storageKey: null,
    };
    const rendered = render(
      <NavigationProvider adapter={navigation.adapter}>
        <ArtifactList {...props} pagedSource={source("first", false)} />
      </NavigationProvider>,
      { wrapper: AppCoreStoryProviders }
    );
    expect(captured.host?.groupedContinuation?.isReady).toBe(false);
    expect(stubReaderCellIds).toEqual([]);
    rendered.rerender(
      <NavigationProvider adapter={navigation.adapter}>
        <ArtifactList {...props} pagedSource={source("first")} />
      </NavigationProvider>
    );
    expect(captured.controller).toBeDefined();
    act(() => captured.controller?.setGroupBy("owner"));
    await waitFor(() => expect(captured.controller?.groupBy).toBe("owner"));

    await waitFor(() =>
      expect(stubReaderCellIds.at(-1)).toEqual([pagedListCellId(null, null)])
    );
    const scroller = rendered.container.querySelector<HTMLElement>(
      "[data-artifact-list-results]"
    );
    if (!scroller) {
      throw new Error("Shared grouped results did not mount");
    }
    expect(scroller.querySelector("[data-grid-cell-id]")).not.toBeNull();
    fireEvent.scroll(scroller);
    await screen.findByText(first.title);
    const firstVersion = rendered.container.querySelector<HTMLElement>(
      '[data-grid-row-id="doc-first"] [data-column-id="currentVersion"]'
    );
    expect(firstVersion).toHaveTextContent("17");
    const firstComments = rendered.container.querySelector<HTMLElement>(
      '[data-grid-row-id="doc-first"] [data-column-id="comments"]'
    );
    expect(firstComments).toHaveTextContent("7");
    act(() => captured.host?.onCellNearEnd?.(JSON.stringify(["No value", ""])));
    await screen.findByText(next.title);
    expect(screen.getByText(first.title)).toBeInTheDocument();
    expect(firstVersion).toHaveTextContent("17");
    expect(firstComments).toHaveTextContent("7");
    expect(stubReaderCellIds.at(-1)).toEqual([pagedListCellId(null, null)]);

    rendered.rerender(
      <NavigationProvider adapter={navigation.adapter}>
        <ArtifactList {...props} pagedSource={source("second")} />
      </NavigationProvider>
    );
    fireEvent.scroll(scroller);
    await screen.findByText(replacement.title);
    expect(screen.queryByText(first.title)).toBeNull();
    expect(screen.queryByText(next.title)).toBeNull();
  });
});
