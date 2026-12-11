// @vitest-environment jsdom

import {
  ArtifactStatusEditSurface,
  ArtifactStatusReadOnlyReason,
} from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import {
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
  prototypeSortColumn,
} from "@repo/app/artifacts/components/artifact-list-model";
import { priorityTriggerLabel } from "@repo/app/documents/components/artifact-field-menus";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { ARTIFACT_PROJECT_FIELD_LABEL } from "@repo/app/projects/lib/project-field-labels";
import { artifactStatusReadOnlyReasonCopy } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactListToolbar } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { render as renderWithNav } from "@repo/app/shared/test-fixtures/render-with-nav";
import { createWrapper } from "@repo/app/shared/test-utils";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  controller: undefined as ArtifactListShellController | undefined,
  host: undefined as ArtifactListHostRendering | undefined,
  documentOverrides: {} as Partial<DocumentWithProject>,
  editHandlers: {} as RowEditHandlers,
  linkedSort: null as { sortBy: string; sortDir: "asc" | "desc" } | null,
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
vi.mock("../documents-prototype-custom-fields", () => ({
  useDocumentsPrototypeCustomFields: () => ({
    columns: [],
    definitionsLoaded: true,
    definitionsError: false,
    fields: [],
    renderCell: () => undefined,
    renderDialog: () => null,
  }),
  documentCustomFieldCreationValues: () => ({}),
}));
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    sortBy: captured.linkedSort?.sortBy ?? null,
    sortDir: captured.linkedSort?.sortDir ?? "asc",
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

const OPTIONS_TRIGGER = /^Options$/;
const GRID_EMPTY_VALUE_SELECTOR = '[data-slot="grid-empty-value"]';
const LINKED_PROJECT = { id: "project-linked", name: "Linked project" };

function listElement(props: Partial<ArtifactListProps> = {}) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <ArtifactList
        artifactKind={ArtifactKind.Document}
        documents={[
          createMockDocument({
            id: "document-1",
            ...captured.documentOverrides,
          }),
        ]}
        editHandlers={captured.editHandlers}
        isError={false}
        isFetching={false}
        isLoading={false}
        refetch={vi.fn()}
        searchParams={{}}
        setScrollContainer={vi.fn()}
        sortPersistenceKey={null}
        storageKey={null}
        {...props}
      />
    </FeatureFlagAdapterProvider>
  );
}

function latest(): ArtifactListShellController {
  if (!captured.controller) {
    throw new Error("GenericArtifactListView was not rendered");
  }
  return captured.controller;
}

function mountController(
  storageKey: string | null = null
): ArtifactListShellController {
  render(listElement({ storageKey }), {
    wrapper: withPageUrlNavigation(createWrapper()),
  });
  return latest();
}

beforeEach(() => {
  captured.controller = undefined;
  captured.host = undefined;
  captured.documentOverrides = {};
  captured.editHandlers = {};
  captured.linkedSort = null;
  localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("Documents Project and Priority columns", () => {
  const COLUMN_IDS: readonly string[] = [
    ISSUE_PROJECT_COLUMN_ID,
    ISSUE_PRIORITY_COLUMN_ID,
  ];

  function remount(): ArtifactListShellController {
    cleanup();
    window.history.replaceState({}, "", "/documents");
    return mountController("documents");
  }

  it("offers both in Show / hide columns, hidden by default, with Project display-only", () => {
    const controller = mountController();
    const byId = new Map(
      controller.configuredColumns.map((column) => [column.id, column])
    );
    expect(byId.get(ISSUE_PRIORITY_COLUMN_ID)).toMatchObject({
      filterable: true,
      groupable: true,
      sortable: true,
    });
    expect(byId.get(ISSUE_PROJECT_COLUMN_ID)).toMatchObject({
      filterable: false,
      groupable: false,
      sortable: false,
    });
    for (const id of COLUMN_IDS) {
      expect(controller.visibleColumnIds.has(id), id).toBe(false);
    }
  });

  it("shows both, keeps them across a remount, and hides them again", () => {
    mountController("documents");
    act(() =>
      latest().setVisibleColumnIds(
        (current) => new Set([...current, ...COLUMN_IDS])
      )
    );
    remount();
    for (const id of COLUMN_IDS) {
      expect(latest().visibleColumnIds.has(id), id).toBe(true);
    }
    act(() =>
      latest().setVisibleColumnIds(
        (current) =>
          new Set([...current].filter((id) => !COLUMN_IDS.includes(id)))
      )
    );
    remount();
    for (const id of COLUMN_IDS) {
      expect(latest().visibleColumnIds.has(id), id).toBe(false);
    }
  });

  it("applies a view saved before either column was offered, then shows them on request", () => {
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
            id: "before-columns",
            state: { ...baseline.state, columnIds: ["owner", "status"] },
          },
        ],
      })
    );
    mountController("documents");
    act(() => latest().applySavedView("before-columns"));
    expect([...latest().visibleColumnIds].sort()).toEqual(["owner", "status"]);
    act(() =>
      latest().setVisibleColumnIds(
        (current) => new Set([...current, ...COLUMN_IDS])
      )
    );
    for (const id of COLUMN_IDS) {
      expect(latest().visibleColumnIds.has(id), id).toBe(true);
    }
  });

  function renderDocumentCell(columnId: string): HTMLElement {
    const artifact = mountController().artifacts[0];
    const renderCell = captured.host?.renderCell;
    if (!(artifact && renderCell)) {
      throw new Error("Document cells were not configured");
    }
    return renderWithNav(<div>{renderCell(columnId, artifact)}</div>).container;
  }

  it("names the owning project", () => {
    captured.documentOverrides = {
      project: { id: LINKED_PROJECT.id, name: LINKED_PROJECT.name },
      projectId: LINKED_PROJECT.id,
    };
    const cell = renderDocumentCell(ISSUE_PROJECT_COLUMN_ID);
    expect(cell.textContent).toBe(LINKED_PROJECT.name);
    expect(cell.querySelector(GRID_EMPTY_VALUE_SELECTOR)).toBeNull();
  });

  it("draws the shared empty value for a projectless document", () => {
    captured.documentOverrides = { project: null, projectId: null };
    const cell = renderDocumentCell(ISSUE_PROJECT_COLUMN_ID);
    expect(cell.querySelector(GRID_EMPTY_VALUE_SELECTOR)).not.toBeNull();
  });

  it("names a document's priority", () => {
    captured.documentOverrides = { priority: Priority.High };
    const cell = renderDocumentCell(ISSUE_PRIORITY_COLUMN_ID);
    expect(
      within(cell).getByText(priorityLabel(Priority.High))
    ).toBeInTheDocument();
    expect(cell.querySelector(GRID_EMPTY_VALUE_SELECTOR)).toBeNull();
  });

  it("edits a document's priority inline through the host's onUpdatePriority", async () => {
    const onUpdatePriority = vi.fn();
    captured.editHandlers = { onUpdatePriority };
    captured.documentOverrides = { priority: Priority.High };
    const cell = renderDocumentCell(ISSUE_PRIORITY_COLUMN_ID);
    fireEvent.pointerDown(
      within(cell).getByRole("button", {
        name: priorityTriggerLabel(Priority.High),
      }),
      { button: 0, ctrlKey: false }
    );
    const menu = await screen.findByRole("menu");
    fireEvent.click(
      within(menu).getByRole("menuitem", {
        name: priorityLabel(Priority.Low),
      })
    );
    expect(onUpdatePriority).toHaveBeenCalledWith(
      "document-1",
      Priority.Low,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("draws read-only Priority and Status cells, with no edit control, when the user cannot update the document", async () => {
    captured.editHandlers = { onUpdatePriority: vi.fn() };
    const withSingleWrite = (id: string, single: boolean) =>
      createMockDocument({
        id,
        priority: Priority.High,
        statusMutation: {
          allowedStatuses: [DocumentStatus.Draft],
          expectedStatusField: "expectedStatus",
          expectedStatusByIdField: "expectedStatusById",
          permissions: {
            [DocumentStatusMutationOperation.Single]: single,
            [DocumentStatusMutationOperation.Bulk]: single,
          },
        },
      });
    render(
      listElement({
        documents: [
          withSingleWrite("document-editable", true),
          withSingleWrite("document-read-only", false),
        ],
      }),
      { wrapper: withPageUrlNavigation(createWrapper()) }
    );
    const renderCell = captured.host?.renderCell;
    const cellFor = (
      id: string,
      columnId: string = ISSUE_PRIORITY_COLUMN_ID
    ) => {
      const artifact = latest().artifacts.find((row) => row.id === id);
      if (!(artifact && renderCell)) {
        throw new Error(`No ${id} row to render`);
      }
      return renderWithNav(<div>{renderCell(columnId, artifact)}</div>)
        .container;
    };

    const readOnlyStatus = cellFor("document-read-only", "status");
    expect(within(readOnlyStatus).queryByRole("button")).toBeNull();
    expect(
      within(readOnlyStatus).getByText(
        artifactStatusReadOnlyReasonCopy(
          ArtifactStatusReadOnlyReason.NotPermitted
        )
      )
    ).toBeInTheDocument();
    expect(
      within(cellFor("document-editable", "status")).getByRole("button")
    ).toBeInTheDocument();

    const readOnly = cellFor("document-read-only");
    expect(
      within(readOnly).getByText(priorityLabel(Priority.High))
    ).toBeInTheDocument();
    expect(within(readOnly).queryByRole("button")).toBeNull();

    const editable = cellFor("document-editable");
    fireEvent.pointerDown(
      within(editable).getByRole("button", {
        name: priorityTriggerLabel(Priority.High),
      }),
      { button: 0, ctrlKey: false }
    );
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("draws the shared empty value for a document with no priority", () => {
    captured.documentOverrides = { priority: null };
    const cell = renderDocumentCell(ISSUE_PRIORITY_COLUMN_ID);
    expect(cell.querySelector(GRID_EMPTY_VALUE_SELECTOR)).not.toBeNull();
  });

  it("offers both columns from the toolbar's Options menu", async () => {
    render(<ArtifactListToolbar controller={mountController()} />);
    fireEvent.pointerDown(
      screen.getAllByRole("button", { name: OPTIONS_TRIGGER })[0],
      { button: 0, ctrlKey: false }
    );
    const menu = await screen.findByRole("menu");
    for (const label of [PRIORITY_COLUMN_LABEL, ARTIFACT_PROJECT_FIELD_LABEL]) {
      expect(
        within(menu).getByRole("menuitem", { name: new RegExp(`^${label}`) })
      ).toBeInTheDocument();
    }
  }, 30_000);
});

describe("Documents Priority sort with an unset priority", () => {
  const document = (priority: Priority | null) =>
    createMockDocument({ id: `document-${priority ?? "unset"}`, priority });
  const ids = (documents: readonly DocumentWithProject[]) =>
    documents.map((row) => row.id);
  const PAGE_ONE = [
    Priority.Low,
    Priority.Medium,
    Priority.High,
    Priority.Urgent,
  ].map(document);
  const PAGE_TWO = [document(null)];

  function linkSortedDescending() {
    captured.linkedSort = {
      sortBy: ISSUE_PRIORITY_COLUMN_ID,
      sortDir: "desc",
    };
    window.history.replaceState(
      {},
      "",
      `/documents?${new URLSearchParams({
        range: "all",
        sort: ISSUE_PRIORITY_COLUMN_ID,
        direction: "desc",
      })}`
    );
  }

  function pagedSource(
    rows: DocumentWithProject[],
    loadedVersion: number
  ): NonNullable<ArtifactListProps["pagedSource"]> {
    return {
      rows,
      total: PAGE_ONE.length + PAGE_TWO.length,
      hasData: true,
      hasMore: rows.length < PAGE_ONE.length + PAGE_TWO.length,
      loadedVersion,
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      isError: false,
      loadMore: vi.fn(),
      refetch: vi.fn(),
      queryIdentity: ["documents-priority-descending"],
      restoreKey: null,
      loadingLabel: "",
      batchColumns: [],
    };
  }

  it("saves the linked sort into a view saved before the sort controls are touched", () => {
    linkSortedDescending();
    render(listElement(), {
      wrapper: withPageUrlNavigation(createWrapper()),
    });
    act(() => latest().saveCurrentView("Linked priority"));
    const saved = latest().savedViews.find(
      (view) => view.name === "Linked priority"
    );
    expect(saved?.state).toMatchObject({
      sortActive: true,
      sortBy: prototypeSortColumn(ISSUE_PRIORITY_COLUMN_ID),
      sortDir: "desc",
    });
  });

  it("keeps an unset row that arrives on page 2 last when the loaded pages re-sort descending", () => {
    linkSortedDescending();
    const view = render(
      listElement({
        pagedSource: pagedSource(PAGE_ONE, 1),
      }),
      { wrapper: withPageUrlNavigation(createWrapper()) }
    );
    expect(latest().sortedArtifacts.map((row) => row.id)).toEqual(
      ids(PAGE_ONE)
    );
    view.rerender(
      listElement({
        pagedSource: pagedSource([...PAGE_ONE, ...PAGE_TWO], 2),
      })
    );
    expect(latest().sortedArtifacts.map((row) => row.id)).toEqual(
      ids([...PAGE_ONE, ...PAGE_TWO])
    );
  });
});
