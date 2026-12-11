// @vitest-environment jsdom

import {
  DocumentStatus,
  DocumentType,
  type FindDocumentsOptions,
  IssueStatus,
} from "@repo/api/src/types/document";
import { ArtifactListBulkActions } from "@repo/app/artifacts/components/artifact-list-bulk-actions";
import { DocumentsUniversalIndexView } from "@repo/app/documents/components/index/documents-universal-index-view";
import { DocumentDetailActionLabel } from "@repo/app/documents/lib/document-detail-actions";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import { DOCUMENTS_LIST_COMMENTS_TOOLTIP } from "@repo/app/documents/lib/documents-list-column-tooltips";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { WebUrlProvider } from "@repo/app/shared/components/web-url-provider";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import {
  createMockDocument,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  ROW_ACTIONS_COLUMN,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECOND_USER = {
  ...TEST_USER,
  email: "grace@example.com",
  firstName: "Grace",
  id: "user-2",
  lastName: "Hopper",
};
const FIRST_OWNER_PATTERN = new RegExp(
  `${TEST_USER.firstName} ${TEST_USER.lastName}`
);
const DOCUMENTS = [
  createMockDocument({
    assignee: TEST_USER,
    assigneeId: TEST_USER.id,
    id: "doc-1",
    slug: "DOC-1",
    status: DocumentStatus.Draft,
    title: "First document",
    type: DocumentType.Doc,

    updatedAt: new Date(),
  }),
  createMockDocument({
    assignee: SECOND_USER,
    assigneeId: SECOND_USER.id,
    id: "doc-2",
    slug: "DOC-2",
    status: DocumentStatus.Approved,
    title: "Second document",
    type: DocumentType.Doc,

    updatedAt: new Date(),
  }),
];

let servedDocuments = DOCUMENTS;

const enabledFlags = vi.hoisted(() => new Set<string>());
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: vi.fn(), post: vi.fn() }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: (params: FindDocumentsOptions) => ({
    data: servedDocuments.filter(
      (item) => params.types?.includes(item.type) ?? true
    ),
    isError: false,
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock(
  "@repo/app/documents/hooks/use-documents-universal-keyset-read",
  () => ({
    useDocumentsUniversalKeysetRead: ({
      listParams,
    }: {
      listParams: FindDocumentsOptions;
    }) => {
      const documents = servedDocuments.filter(
        (item) => listParams.types?.includes(item.type) ?? true
      );
      return {
        read: {
          documents,
          isError: false,
          isFetching: false,
          isLoading: false,
          refetch: vi.fn(),
        },
        request: { scope: listParams, expression: {} },
        hasData: true,
        hasMore: false,
        total: documents.length,
        loadedVersion: 1,
        isGrouped: false,
        loadNextPage: vi.fn(),
      };
    },
  })
);
vi.mock(
  "@repo/app/documents/hooks/use-documents-index-paging",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    useDocumentsIndexPageClamp: () => undefined,
    useDocumentsIndexPaging: () => ({
      isPageSizeReady: true,
      offset: 0,
      page: 0,
      pageSize: 25,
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
  () => ({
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
    ...(await importOriginal<
      typeof import("@repo/app/documents/components/table/documents-bulk-actions")
    >()),
    DocumentsBulkActions: () => null,
    useDocumentsBulkActionDescriptors: () => [],
  })
);
const deleteRow = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: () => deleteRow,
}));
vi.mock("@repo/app/documents/components/index/documents-create-action", () => ({
  useDocumentsCreateAction: () => vi.fn(),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: TEST_USER }),
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", () => ({
  useOrgUsersAsPopoverUsers: () => [],
  useOrgUsersPopoverQuery: () => ({ users: [], isLoading: false }),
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
  useViewStateKeyResolution: (key: string) => ({ key, isReady: true }),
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

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  enabledFlags.clear();
  servedDocuments = DOCUMENTS;
  restoreWidth = stubContainerWidthPx(1440);
});

afterEach(() => {
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("DocumentsUniversalIndexView selection reconciliation", () => {
  it("prunes a collapsed owner band and clears selection when an emptied read unmounts results", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    await user.click(screen.getByLabelText("Owner column options"));
    await user.click(screen.getByRole("menuitem", { name: "Group" }));
    selectDocument("doc-1");
    selectDocument("doc-2", true);
    await user.click(groupToggle(FIRST_OWNER_PATTERN));
    await user.click(groupToggle(FIRST_OWNER_PATTERN));
    expect(documentRow("doc-1")).toHaveAttribute("aria-selected", "false");
    expect(documentRow("doc-2")).toHaveAttribute("aria-selected", "true");

    servedDocuments = [];
    rerender(<DocumentsUniversalIndexView />);
    await waitFor(() =>
      expect(document.querySelector('[data-grid-row-id="doc-1"]')).toBeNull()
    );
    servedDocuments = DOCUMENTS;
    rerender(<DocumentsUniversalIndexView />);
    expect(documentRow("doc-1")).toHaveAttribute("aria-selected", "false");
    expect(documentRow("doc-2")).toHaveAttribute("aria-selected", "false");
  });
});

// box.
describe("DocumentsUniversalIndexView search box", () => {
  it("renders no search box", () => {
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });

    expect(documentRow("doc-1")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });
});

describe("DocumentsUniversalIndexView selection announcer", () => {
  it("mounts exactly one polite selection region with the bulk rail on", () => {
    enabledFlags.add(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY);
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    selectDocument("doc-1");
    selectDocument("doc-2", true);

    const regions = document.querySelectorAll('output[aria-live="polite"]');
    expect(regions).toHaveLength(1);
    expect(regions[0]).toHaveTextContent(TWO_SELECTED_PATTERN);
  });
});

describe.each([
  ["rail", true],
  ["fallback bar", false],
] as const)("DocumentsUniversalIndexView %s mouse press", (_bar, rail) => {
  it("keeps the selection when a bar control is pressed", () => {
    if (rail) {
      enabledFlags.add(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY);
    }
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    selectDocument("doc-1");
    selectDocument("doc-2", true);
    const controls = barControls(rail);
    expect(controls.length).toBeGreaterThan(0);

    for (const control of controls) {
      fireEvent.pointerDown(control, { button: 0 });
      expect(documentRow("doc-1")).toHaveAttribute("aria-selected", "true");
      expect(documentRow("doc-2")).toHaveAttribute("aria-selected", "true");
    }

    fireEvent.pointerDown(document.body, { button: 0 });
    expect(documentRow("doc-1")).toHaveAttribute("aria-selected", "false");
    expect(documentRow("doc-2")).toHaveAttribute("aria-selected", "false");
  });

  it("does not clear a newer selection when Delete returns for the earlier rows", async () => {
    if (rail) {
      enabledFlags.add(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY);
    }
    const pending = createDeferred<boolean>();
    deleteRow.mockClear().mockReturnValueOnce(pending.promise);
    const onClear = vi.fn();
    const onRetain = vi.fn();
    const bars = (position: number) => (
      <ArtifactListBulkActions
        documents={DOCUMENTS.slice(position, position + 1)}
        onClear={onClear}
        onRetain={onRetain}
        users={[]}
      />
    );
    const { rerender } = render(bars(0), { wrapper: queryWrapper });
    fireEvent.click(screen.getByRole("button", { name: DELETE_LABEL }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: DELETE_LABEL }));
    await waitFor(() => expect(deleteRow).toHaveBeenCalledTimes(1));
    rerender(bars(1));
    await act(async () => pending.resolve(true));

    expect(deleteRow).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ id: "doc-1" }),
      }),
      { silent: true }
    );
    expect(onClear).not.toHaveBeenCalled();
    expect(onRetain).not.toHaveBeenCalled();
  });
});

describe("DocumentsUniversalIndexView rail bulk-action parity", () => {
  it("offers exactly the shared bulk actions for the same selection", () => {
    enabledFlags.add(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY);
    const shared = render(
      <ArtifactListBulkActions
        documents={DOCUMENTS}
        onClear={vi.fn()}
        onRetain={vi.fn()}
        users={[]}
      />,
      { wrapper: queryWrapper }
    );
    const sharedActions = controlNames(shared.container);
    shared.unmount();
    expect(sharedActions.length).toBeGreaterThan(0);

    const list = render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    selectDocument("doc-1");
    selectDocument("doc-2", true);

    expect(controlNames(bulkBar(list.container))).toEqual(sharedActions);
  });
});

describe("DocumentsUniversalIndexView bulk actions with the rail off", () => {
  it("keeps today's selection bar, not the shared toolbar", () => {
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    selectDocument("doc-1");
    selectDocument("doc-2", true);

    expect(screen.getByText(TWO_ITEMS_SELECTED_PATTERN)).toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});

describe("DocumentsUniversalIndexView header tooltips", () => {
  it("renders DI-04's Comments tooltip and never the placeholder", () => {
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });

    const rendered = [
      document.body.textContent ?? "",
      ...[...document.querySelectorAll("[title],[aria-label]")].map(
        (element) =>
          `${element.getAttribute("title") ?? ""} ${element.getAttribute("aria-label") ?? ""}`
      ),
    ].join(" ");
    expect(rendered).not.toContain("Optional column header tool tip");
    expect(rendered).toContain(DOCUMENTS_LIST_COMMENTS_TOOLTIP);
  });
});

describe("DocumentsUniversalIndexView population", () => {
  it("AC-001 AC-003 keeps documents with and without projects while excluding Issues and Templates", () => {
    servedDocuments = [
      createMockDocument({
        updatedAt: new Date(),
        id: "with-project",
        projectId: "project-1",
        type: DocumentType.Prd,
      }),
      createMockDocument({
        updatedAt: new Date(),
        id: "without-project",
        projectId: null,
        type: DocumentType.Doc,
      }),
      createMockDocument({
        updatedAt: new Date(),
        id: "issue",
        status: IssueStatus.Todo,
        type: DocumentType.Feature,
      }),
      createMockDocument({
        updatedAt: new Date(),
        id: "template",
        type: DocumentType.Template,
      }),
    ];
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });

    for (const id of ["with-project", "without-project"]) {
      expect(documentRow(id)).toBeInTheDocument();
    }
    for (const id of ["issue", "template"]) {
      expect(document.querySelector(`[data-grid-row-id="${id}"]`)).toBeNull();
    }
  });
});

// PRD-798 L-15 (ISS-13111 C1): each row's actions menu, through the shared
// list's row context-menu slot (ISS-14491).
describe("DocumentsUniversalIndexView row actions", () => {
  it("offers Move to Project and Delete on a row, and Delete asks first", async () => {
    deleteRow.mockClear();
    const user = userEvent.setup();
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });

    // ISS-14491 ("Drop it"): the menu opens on a right-click on the row.
    await user.pointer({ keys: "[MouseRight]", target: documentRow("doc-1") });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())
    ).toEqual([
      "Open detail",
      "Open in new tab",
      "Copy link",
      DocumentDetailActionLabel.MoveToProject,
      DocumentDetailActionLabel.Delete,
    ]);
    await user.click(
      screen.getByRole("menuitem", { name: DocumentDetailActionLabel.Delete })
    );

    expect(deleteRow).not.toHaveBeenCalled();
    const confirm = screen
      .getAllByRole("button", { name: DocumentDetailActionLabel.Delete })
      .at(-1);
    if (!confirm) {
      throw new Error("Expected the delete confirmation");
    }
    await user.click(confirm);
    await waitFor(() =>
      expect(deleteRow).toHaveBeenCalledWith({
        kind: "document",
        data: expect.objectContaining({ id: "doc-1" }),
      })
    );
  });

  it("opens the same menu from Shift+F10 on a focused row", () => {
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    const cell = documentRow("doc-2").querySelector<HTMLElement>(
      "[data-grid-lead-cell]"
    );
    if (!cell) {
      throw new Error("Expected the row's lead cell");
    }
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: "F10", shiftKey: true });
    expect(
      screen.getByRole("menuitem", {
        name: DocumentDetailActionLabel.MoveToProject,
      })
    ).toBeInTheDocument();
  });

  // ISS-14491 ruling D (Daveth Oakhurst, 2026-11-24): web keeps "Open in new
  // tab"; every Desktop list hides it.
  it("opens the row href in a new tab on a host with browser tabs", async () => {
    const open = vi.spyOn(globalThis.window, "open").mockReturnValue(null);
    try {
      const user = userEvent.setup();
      render(<DocumentsUniversalIndexView />, {
        wrapper: queryWrapper,
      });
      // The list's own row route; the harness's org path is the identity.
      const href = DOCUMENTS[0] && getDocumentRoute(DOCUMENTS[0]);
      expect(href).toBeTruthy();
      fireEvent.contextMenu(documentRow("doc-1"));
      expect(
        screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())
      ).toEqual([
        "Open detail",
        "Open in new tab",
        "Copy link",
        DocumentDetailActionLabel.MoveToProject,
        DocumentDetailActionLabel.Delete,
      ]);
      await user.click(
        screen.getByRole("menuitem", {
          name: "Open in new tab",
        })
      );
      expect(open).toHaveBeenCalledWith(
        new URL(href ?? "", globalThis.location.href).toString(),
        "_blank",
        "noopener,noreferrer"
      );
    } finally {
      open.mockRestore();
    }
  });

  it("hides Open in new tab on a host without browser tabs (Desktop)", () => {
    render(
      <WebUrlProvider
        newTab={false}
        resolve={(href) => new URL(href, globalThis.location.href).toString()}
      >
        <DocumentsUniversalIndexView />
      </WebUrlProvider>,
      {
        wrapper: queryWrapper,
      }
    );
    fireEvent.contextMenu(documentRow("doc-1"));
    expect(
      screen.queryByRole("menuitem", {
        name: "Open in new tab",
      })
    ).toBeNull();
  });

  it("renders no row actions column and no per-row trigger", () => {
    render(<DocumentsUniversalIndexView />, {
      wrapper: queryWrapper,
    });
    expect(
      screen.queryByRole("columnheader", { name: ROW_ACTIONS_COLUMN.ariaLabel })
    ).toBeNull();
    expect(
      document.querySelector(`[data-column-id="${ROW_ACTIONS_COLUMN_ID}"]`)
    ).toBeNull();
    expect(
      within(documentRow("doc-1")).queryByRole("button", {
        name: MORE_ACTIONS_LABEL,
      })
    ).toBeNull();
  });
});

function controlNames(root: Element): string[] {
  return within(root as HTMLElement)
    .getAllByRole("button")
    .map(
      (control) =>
        control.getAttribute("aria-label") ?? control.textContent?.trim() ?? ""
    )
    .filter((name) => !CLEAR_CONTROL_PATTERN.test(name))
    .sort();
}

function bulkBar(root: HTMLElement): HTMLElement {
  return within(root).getByRole("toolbar");
}

function queryWrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

const TWO_SELECTED_PATTERN = /^2 \S+ selected$/;

function documentRow(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected document row ${id}`);
  }
  return row;
}

function selectDocument(id: string, additive = false): void {
  const cell = documentRow(id).querySelector<HTMLElement>(
    '[data-column-id="updated"]'
  );
  if (!cell) {
    throw new Error(`Expected selectable document cell ${id}`);
  }
  fireEvent.click(cell, { ctrlKey: additive });
}

function groupToggle(name: RegExp): HTMLElement {
  const toggle = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.hasAttribute("aria-expanded"));
  if (!toggle) {
    throw new Error(`Expected group toggle ${name.source}`);
  }
  return toggle;
}

vi.mock("@repo/app/tags/hooks/use-tags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/tags/hooks/use-tags")>()),
  useTags: () => ({ data: [], isLoading: false, isError: false }),
  useApplyTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const TWO_ITEMS_SELECTED_PATTERN = /^2 items selected$/;
const DELETE_LABEL = "Delete";
const MORE_ACTIONS_LABEL = "More actions";
const CLEAR_CONTROL_PATTERN = /^Clear (selection|Selected)$/;

function barControls(rail: boolean): HTMLElement[] {
  const bar = rail
    ? bulkBar(document.body)
    : screen.getByText(TWO_ITEMS_SELECTED_PATTERN).parentElement;
  if (!bar) {
    throw new Error("Expected the Documents bulk bar");
  }
  return within(bar)
    .getAllByRole("button")
    .filter(
      (control) =>
        !(
          CLEAR_CONTROL_PATTERN.test(
            control.getAttribute("aria-label") ?? ""
          ) || CLEAR_CONTROL_PATTERN.test(control.textContent?.trim() ?? "")
        )
    );
}
