import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  type BatchMutationResponse,
  batchItemApplied,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import {
  type TableBulkActionDescriptor,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, type Mock, test, vi } from "vitest";
import { DOCUMENT_DESIGN_ARTIFACT } from "../../../documents/components/detail-design/document-detail-design-fixtures";
import {
  DOCUMENTS_RAIL_DELETE_ACTION_ID,
  documentsRailActions,
} from "../../../documents/components/table/documents-bulk-rail";
import { BULK_PRIORITY_ACTION_LABEL } from "../../../shared/bulk-actions/bulk-selection-copy";
import type * as BulkActionBarModule from "../../../shared/components/generic-artifact-surface/bulk-action-bar";
import {
  ArtifactKind,
  type GenericArtifact,
} from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { createDeferred } from "../../../shared/test-fixtures/deferred";
import { lastToastAction } from "../../../shared/test-fixtures/toast-action";
import {
  createWrapper,
  createWrapperWithClient,
} from "../../../shared/test-utils";
import { projectTreeKeys } from "../../hooks/project-tree-keys";
import {
  ProjectListSelectionActions,
  ProjectRegisteredSelectionActions,
} from "../project-registered-selection-actions";

type MoveDialogProps = {
  entities: readonly { id: string; projectId?: string | null }[];
  onSuccess?: () => void;
  teamId?: string | null;
};

const h = vi.hoisted(() => {
  const moveDialogs: MoveDialogProps[] = [];
  return {
    flags: new Map<string, boolean>(),
    apiAvailable: true,
    statusEnabled: true,
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    deleteDocuments: vi.fn(),
    mergeDocuments: vi.fn(),
    toastError: vi.fn(),
    barActions: [] as readonly TableBulkActionDescriptor[],
    toastSuccess: vi.fn(),
    toastWarning: vi.fn(),
    moveDialogs,
  };
});

vi.mock("@repo/app/documents/components/move-entity-dialog", () => ({
  MoveEntityDialog: (props: MoveDialogProps) => {
    h.moveDialogs.push(props);
    return <div aria-label="Move to Project dialog" role="dialog" />;
  },
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: h.toastError,
    success: h.toastSuccess,
    warning: h.toastWarning,
  },
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: (key: string) => h.flags.get(key) ?? false,
}));
vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () =>
    h.apiAvailable ? { post: h.post, patch: h.patch, put: h.put } : null,
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchDeleteDocuments: () => ({
    isPending: false,
    mutateAsync: h.deleteDocuments,
  }),
  useMergeDocuments: () => ({
    isPending: false,
    mutateAsync: h.mergeDocuments,
  }),
}));
vi.mock("@repo/app/documents/components/table/bulk-status-picker", () => ({
  BULK_STATUS_ACTION_ID: "bulk-status",
  statusUpdateErrorMessage: () => "status failed",
  useBulkStatusAction: (_rows: unknown, rowIds: readonly string[]) =>
    h.statusEnabled
      ? {
          applicableIds: rowIds,
          icon: null,
          id: "bulk-status",
          kind: "picker",
          label: "Change Status",
          onSelect: vi.fn(),
          emptyLabel: "none",
          executeForRegistry: vi.fn(),
          options: [],
          undo: TableBulkActionUndo.NotImplemented,
        }
      : null,
}));
vi.mock("@repo/app/documents/components/table/bulk-priority-picker", () => ({
  BULK_PRIORITY_ACTION_ID: "bulk-priority",
  useBulkPriorityAction: () => ({
    emptyLabel: "No priorities available",
    icon: null,
    id: "bulk-priority",
    kind: "picker",
    label: "Change Priority",
    onSelect: vi.fn(),
    options: [{ id: Priority.High, label: "High" }],
    undo: TableBulkActionUndo.Supported,
  }),
}));
vi.mock("@repo/app/tags/components/bulk-tag-action", () => ({
  useBulkTagFamilyActions: () => [],
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar",
  async (importOriginal) => {
    const actual = await importOriginal<typeof BulkActionBarModule>();
    return {
      ...actual,
      ArtifactBulkActionBar: (
        props: Parameters<typeof actual.ArtifactBulkActionBar>[0]
      ) => {
        h.barActions = props.actions;
        return <actual.ArtifactBulkActionBar {...props} />;
      },
    };
  }
);

const FIRST = "a1";
const SECOND = "a2";
const THIRD = "a3";
const now = new Date("2026-10-19T12:00:00Z");

function detailed(id: string): DetailedArtifact {
  return {
    id,
    organizationId: "org",
    projectId: "p1",
    type: ArtifactType.Document,
    subtype: ArtifactSubtype.Feature,
    name: `Name ${id}`,
    slug: `ISS-${id}`,
    status: IssueStatus.Todo,
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: 0,
    createdById: "u1",
    createdAt: now,
    updatedAt: now,
  };
}

function row(id: string, overrides: Partial<GenericArtifact> = {}) {
  return {
    ...DOCUMENT_DESIGN_ARTIFACT,
    id,
    kind: ArtifactKind.Issue,
    ...overrides,
  };
}

const otherProject: ProjectWithDetails = {
  id: "p2",
  organizationId: "org",
  name: "Other project",
  description: null,
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: "u1",
  slug: "PRO-2",
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: now,
  updatedAt: now,
  completionPercentage: 0,
  teams: [],
};

type Handlers = {
  onClear: Mock<() => void>;
  onRetain: Mock<(ids: readonly string[]) => void>;
  rerenderRows: (rows: readonly GenericArtifact[]) => void;
};

function mount(
  options: {
    rows?: readonly GenericArtifact[];
    hierarchyRows?: readonly GenericArtifact[];
    artifactsById?: ReadonlyMap<string, DetailedArtifact>;
    queryClient?: QueryClient;
  } = {}
): Handlers {
  const handlers = {
    onClear: vi.fn<() => void>(),
    onRetain: vi.fn<(ids: readonly string[]) => void>(),
  };
  const selectedRows = options.rows ?? [row(FIRST), row(SECOND)];
  const renderActions = (rows: readonly GenericArtifact[]) => (
    <ProjectRegisteredSelectionActions
      artifactsById={
        options.artifactsById ??
        new Map([
          [FIRST, detailed(FIRST)],
          [SECOND, detailed(SECOND)],
        ])
      }
      favoriteIds={new Set()}
      favoritesLoaded
      hierarchyRows={options.hierarchyRows}
      onClear={handlers.onClear}
      onRetain={handlers.onRetain}
      project={null}
      selectedRows={rows}
      teamId="team-1"
      users={[]}
    />
  );
  const view = render(renderActions(selectedRows), {
    wrapper: options.queryClient
      ? createWrapperWithClient(options.queryClient)
      : createWrapper(),
  });
  return {
    ...handlers,
    rerenderRows: (rows) => view.rerender(renderActions(rows)),
  };
}

async function confirmDeleteOfBoth() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Delete" }));
}

describe("ProjectRegisteredSelectionActions branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.flags = new Map([[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY, true]]);
    h.apiAvailable = true;
    h.statusEnabled = true;
    h.deleteDocuments.mockResolvedValue({
      deletedIds: [FIRST, SECOND],
      failedIds: [],
    });
    h.mergeDocuments.mockResolvedValue({});
  });

  test("the list host falls back to the legacy bar, with Change Priority, when the bulk-bar flag is off", () => {
    h.flags.set(ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY, false);
    render(
      <ProjectListSelectionActions
        artifactsById={new Map()}
        favoriteIds={new Set()}
        favoritesLoaded
        moveEnabled
        onClear={vi.fn()}
        onFavorite={vi.fn()}
        onMove={vi.fn()}
        onRetain={vi.fn()}
        project={otherProject}
        projects={[otherProject]}
        selectedIds={new Set([FIRST])}
        selectedRows={[row(FIRST)]}
        users={[]}
      />,
      { wrapper: createWrapper() }
    );
    expect(
      screen.getByRole("button", { name: "Clear selection" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: BULK_PRIORITY_ACTION_LABEL })
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: registeredDeleteLabel() })
    ).toBeNull();
  });

  test("renders nothing for an empty selection", () => {
    mount({ rows: [] });
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("drops status when its gate is off", () => {
    h.statusEnabled = false;
    mount();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change Status" })).toBeNull();
  });

  test("AC-4: Move to Project is offered without a placement gate", () => {
    mount();
    expect(
      screen.getByRole("button", { name: "Move to Project" })
    ).toBeTruthy();
  });

  test("a row with no bulk kind empties the registry rows, leaving only Merge", () => {
    mount({ rows: [row(FIRST), row(SECOND, { kind: ArtifactKind.Agent })] });
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    expect(screen.getByRole("button", { name: "Merge" })).toBeTruthy();
  });

  test("AC-4: Move to Project opens the shared move dialog for the selection", async () => {
    h.moveDialogs = [];
    const user = userEvent.setup();
    const handlers = mount();
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Move to Project" }));
    expect(
      await screen.findByRole("dialog", { name: "Move to Project dialog" })
    ).toBeTruthy();
    const props = h.moveDialogs.at(-1);
    expect(props?.entities.map((entity) => entity.id)).toEqual([FIRST, SECOND]);
    expect(props?.teamId).toBe("team-1");
    props?.onSuccess?.();
    expect(handlers.onClear).toHaveBeenCalledTimes(1);
  });

  test.each([
    {
      name: "a parent and its child",
      rows: [row(FIRST), row(SECOND, { parentArtifactId: FIRST })],
      hierarchy: undefined,
    },
    {
      name: "a grandparent and its grandchild, the row between unselected",
      rows: [row(FIRST), row(THIRD, { parentArtifactId: SECOND })],
      hierarchy: [
        row(FIRST),
        row(SECOND, { parentArtifactId: FIRST }),
        row(THIRD, { parentArtifactId: SECOND }),
      ],
    },
  ])(
    "AC-4: Move to Project hands the dialog one subtree for $name",
    async ({ rows, hierarchy }) => {
      h.moveDialogs = [];
      const user = userEvent.setup();
      mount({
        rows,
        hierarchyRows: hierarchy,
        artifactsById: new Map(
          rows.map((item) => [item.id, detailed(item.id)])
        ),
      });
      await user.click(screen.getByRole("button", { name: "Move to Project" }));
      await screen.findByRole("dialog", { name: "Move to Project dialog" });
      expect(h.moveDialogs.at(-1)?.entities.map((entity) => entity.id)).toEqual(
        [FIRST]
      );
    }
  );

  test("clears the selection when every targeted delete succeeds", async () => {
    const handlers = mount();
    await confirmDeleteOfBoth();
    await waitFor(() =>
      expect(h.deleteDocuments).toHaveBeenCalledWith([FIRST, SECOND])
    );
    await waitFor(() => expect(handlers.onClear).toHaveBeenCalled());
    expect(handlers.onRetain).not.toHaveBeenCalled();
    expect(h.toastSuccess).toHaveBeenCalledExactlyOnceWith("Deleted 2 items");
  });

  test("retains only the rows whose delete failed", async () => {
    h.deleteDocuments.mockResolvedValue({
      deletedIds: [FIRST],
      failedIds: [SECOND],
    });
    const handlers = mount();
    await confirmDeleteOfBoth();
    await waitFor(() =>
      expect(handlers.onRetain).toHaveBeenCalledWith([SECOND])
    );
    expect(handlers.onClear).not.toHaveBeenCalled();
    expect(h.toastWarning).toHaveBeenCalledExactlyOnceWith(
      "Deleted 1 of 2 items. 1 failed."
    );
    expect(h.toastError).not.toHaveBeenCalled();
  });

  test("retries a partial delete with only the rows that failed (ISS-13808)", async () => {
    h.deleteDocuments.mockResolvedValue({
      deletedIds: [FIRST],
      failedIds: [SECOND],
    });
    mount();
    await confirmDeleteOfBoth();
    await waitFor(() => expect(h.toastWarning).toHaveBeenCalledOnce());

    const dialog = screen.getByRole("dialog");
    await userEvent
      .setup()
      .click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(h.deleteDocuments).toHaveBeenCalledTimes(2));
    expect(h.deleteDocuments).toHaveBeenNthCalledWith(1, [FIRST, SECOND]);
    expect(h.deleteDocuments).toHaveBeenNthCalledWith(2, [SECOND]);
  });

  test("merges the two selected documents and clears the selection", async () => {
    const user = userEvent.setup();
    const handlers = mount();
    await user.click(screen.getByRole("button", { name: "Merge" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    await waitFor(() =>
      expect(h.mergeDocuments).toHaveBeenCalledWith({
        primaryDocumentId: FIRST,
        secondaryDocumentId: SECOND,
      })
    );
    await waitFor(() => expect(handlers.onClear).toHaveBeenCalled());
    expect(h.toastSuccess).toHaveBeenCalledExactlyOnceWith(
      `Merged ISS-${SECOND} into ISS-${FIRST}`
    );
  });

  test.each([
    [new Error("conflict"), "conflict"],
    ["nope", "Failed to merge artifacts"],
  ])("shows the merge error for rejection %s", async (reason, message) => {
    h.mergeDocuments.mockRejectedValue(reason);
    const user = userEvent.setup();
    const handlers = mount();
    await user.click(screen.getByRole("button", { name: "Merge" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect(handlers.onClear).not.toHaveBeenCalled();
  });

  test("routes the priority pick through the API client", async () => {
    h.post.mockResolvedValue({ results: [] });
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    await user.click(screen.getByRole("button", { name: "High" }));
    await waitFor(() =>
      expect(h.post).toHaveBeenCalledWith(
        `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        expect.objectContaining({
          documentIds: [FIRST, SECOND],
          priority: Priority.High,
        })
      )
    );
  });

  test("refreshes the project tree after a priority write even when selection changes", async () => {
    const write = createDeferred<BatchMutationResponse>();
    h.post.mockReturnValue(write.promise);
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { gcTime: Number.POSITIVE_INFINITY, retry: false },
      },
    });
    const treeKey = projectTreeKeys.detail("p1");
    queryClient.setQueryData(treeKey, { rows: [FIRST] });
    const handlers = mount({ rows: [row(FIRST)], queryClient });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    await user.click(screen.getByRole("button", { name: "High" }));
    await waitFor(() =>
      expect(h.post).toHaveBeenCalledWith(
        `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        expect.objectContaining({ documentIds: [FIRST] })
      )
    );
    handlers.rerenderRows([row(SECOND)]);
    write.resolve({ results: [batchItemApplied(FIRST)] });

    await waitFor(() =>
      expect(queryClient.getQueryState(treeKey)?.isInvalidated).toBe(true)
    );
    expect(handlers.onClear).not.toHaveBeenCalled();
    expect(handlers.onRetain).not.toHaveBeenCalled();
  });

  test.each([
    {
      selection: "only issues",
      rows: [row(FIRST), row(SECOND)],
      second: detailed(SECOND),
      undo: TableBulkActionUndo.Supported,
    },
    {
      selection: "a branch",
      rows: [row(FIRST), row(SECOND, { kind: ArtifactKind.Branch })],
      second: { ...detailed(SECOND), type: ArtifactType.Branch },
      undo: TableBulkActionUndo.Supported,
    },
  ])(
    "declares priority Undo $undo for a selection with $selection",
    ({ rows, second, undo }) => {
      mount({
        rows,
        artifactsById: new Map([
          [FIRST, detailed(FIRST)],
          [SECOND, second],
        ]),
      });
      const priority = h.barActions.find(
        (action) => action.id === "bulk-priority"
      );
      expect(priority?.undo).toBe(undo);
    }
  );

  test("clicking Undo restores a Branch priority through PATCH after a mixed selection", async () => {
    h.post.mockResolvedValue({ results: [batchItemApplied(FIRST)] });
    h.patch.mockResolvedValue({});
    h.put.mockResolvedValue({});
    mount({
      rows: [row(FIRST), row(SECOND, { kind: ArtifactKind.Branch })],
      artifactsById: new Map([
        [FIRST, detailed(FIRST)],
        [
          SECOND,
          {
            ...detailed(SECOND),
            type: ArtifactType.Branch,
            priority: Priority.Low,
          },
        ],
      ]),
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    await user.click(screen.getByRole("button", { name: "High" }));
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalled());
    lastToastAction(h.toastSuccess).onClick();
    await waitFor(() =>
      expect(h.patch).toHaveBeenCalledWith(`/branches/${SECOND}`, {
        priority: Priority.Low,
        expectedPriority: Priority.High,
      })
    );
  });

  test("reports a failure instead of posting when no API client exists", async () => {
    h.apiAvailable = false;
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Change Priority" }));
    await user.click(screen.getByRole("button", { name: "High" }));
    await waitFor(() => expect(h.toastError).toHaveBeenCalled());
    expect(h.post).not.toHaveBeenCalled();
  });
});

function registeredDeleteLabel(): string {
  const action = documentsRailActions({
    canBulkDelete: true,
    canBulkMove: false,
    canMerge: false,
    mutations: [],
    onBulkDelete: vi.fn(),
    onBulkMove: vi.fn(),
    onMerge: vi.fn(),
  }).find((candidate) => candidate.id === DOCUMENTS_RAIL_DELETE_ACTION_ID);
  if (!action) {
    throw new Error("Expected the registered Delete action");
  }
  return action.label;
}
