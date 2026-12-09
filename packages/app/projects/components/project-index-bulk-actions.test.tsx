import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { UndoApiMethod } from "@repo/api/src/types/undo-command";
import { BULK_PRIORITY_ACTION_ID } from "@repo/app/documents/components/table/bulk-priority-picker";
import { bulkFieldUpdatedMessage } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  PRIORITY_LABELS,
  PRIORITY_OPTIONS_HIGHEST_FIRST,
} from "@repo/app/shared/lib/priority-constants";
import type {
  TableBulkActionDescriptor,
  TableBulkActionOption,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/vocabulary/priority-order";
import { renderHook as renderQueryHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { lastToastAction } from "../../shared/test-fixtures/toast-action";
import { createWrapper } from "../../shared/test-utils";
import { useProjectIndexBulkActions } from "./project-index-bulk-actions";

const mocks = vi.hoisted(() => ({
  batchDocumentPriority: vi.fn(),
  favorite: vi.fn(),
  hookOptions: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  unfavorite: vi.fn(),
  updateOwner: vi.fn(),
  updatePriority: vi.fn(),
  updateStatus: vi.fn(),
  runUndo: vi.fn(),
  undoEnabled: false,
}));

vi.mock("@repo/app/shared/bulk-actions/bulk-undo", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/app/shared/bulk-actions/bulk-undo")
  >()),
  useRunBulkUndo: () => (mocks.undoEnabled ? mocks.runUndo : undefined),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  },
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({
    isPending: false,
    mutateAsync: mocks.batchDocumentPriority,
  }),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => true,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: [] }),
}));

vi.mock("@repo/app/projects/hooks/use-projects", () => ({
  useFavoriteProject: (options: unknown) => {
    mocks.hookOptions("favorite", options);
    return { mutateAsync: mocks.favorite };
  },
  useFavoriteProjects: () => ({
    data: [{ id: "11111111-1111-4111-8111-111111111111" }],
  }),
  useUnfavoriteProject: (options: unknown) => {
    mocks.hookOptions("unfavorite", options);
    return { mutateAsync: mocks.unfavorite };
  },
  useUpdateProjectAssignee: (options: unknown) => {
    mocks.hookOptions("owner", options);
    return { mutateAsync: mocks.updateOwner };
  },
  useUpdateProjectPriority: (options: unknown) => {
    mocks.hookOptions("priority", options);
    return { mutateAsync: mocks.updatePriority };
  },
  useUpdateProjectStatus: (options: unknown) => {
    mocks.hookOptions("status", options);
    return { mutateAsync: mocks.updateStatus };
  },
}));

const PROJECT_A = project("11111111-1111-4111-8111-111111111111", "Apollo");
const PROJECT_B = project("22222222-2222-4222-8222-222222222222", "Borealis");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.undoEnabled = false;
});

describe("Projects index bulk actions", () => {
  it("offers every action supported by Project rows and no artifact-only action", () => {
    const { result } = renderHook(() =>
      useProjectIndexBulkActions({
        projects: [PROJECT_A, PROJECT_B],
        selectedIds: new Set([PROJECT_A.id, PROJECT_B.id]),
      })
    );

    expect(result.current.enabled).toBe(true);
    expect(result.current.actions.map((action) => action.id)).toEqual([
      ArtifactBulkAction.ChangeFavorite,
      ArtifactBulkAction.ChangeStatus,
      BULK_PRIORITY_ACTION_ID,
      ArtifactBulkAction.ChangeOwner,
    ]);
  });

  it("silences every per-project write so the run reports in one toast (ISS-13808)", () => {
    renderHook(() =>
      useProjectIndexBulkActions({
        projects: [PROJECT_A, PROJECT_B],
        selectedIds: new Set([PROJECT_A.id, PROJECT_B.id]),
      })
    );

    expect(
      Object.fromEntries(mocks.hookOptions.mock.calls.slice(0, 5))
    ).toEqual({
      favorite: { suppressDefaultErrorToast: true },
      unfavorite: { suppressDefaultErrorToast: true },
      owner: { suppressDefaultErrorToast: true },
      status: { suppressDefaultErrorToast: true },
      priority: { suppressDefaultErrorToast: true },
    });
  });

  it("offers the row editor's priorities, highest first, then No priority", () => {
    const priority = renderPriorityAction([PROJECT_A.id]);

    expect(priority.options.map((option) => option.label)).toEqual([
      ...PRIORITY_OPTIONS_HIGHEST_FIRST.map((value) => PRIORITY_LABELS[value]),
      PRIORITY_LABEL_NONE,
    ]);
  });

  it("sets the chosen priority on every selected Project through the project mutation", async () => {
    mocks.updatePriority.mockResolvedValue(undefined);
    const priority = renderPriorityAction([PROJECT_A.id, PROJECT_B.id]);
    const selection = { clear: vi.fn(), retain: vi.fn() };

    const applied = await priority.onSelect(
      [PROJECT_A.id, PROJECT_B.id],
      optionLabelled(priority, PRIORITY_LABELS[Priority.Urgent]),
      selection
    );

    expect(applied).toBe(true);
    expect(mocks.updatePriority.mock.calls).toEqual([
      [{ projectId: PROJECT_A.id, priority: Priority.Urgent }],
      [{ projectId: PROJECT_B.id, priority: Priority.Urgent }],
    ]);
    expect(mocks.batchDocumentPriority).not.toHaveBeenCalled();
    expect(mocks.toastSuccess.mock.calls).toEqual([
      [bulkFieldUpdatedMessage(2, PRIORITY_LABELS[Priority.Urgent])],
    ]);
    expect(selection.clear).toHaveBeenCalledTimes(1);
    expect(selection.retain).not.toHaveBeenCalled();
  });

  it("clears priority when No priority is chosen", async () => {
    mocks.updatePriority.mockResolvedValue(undefined);
    const priority = renderPriorityAction([PROJECT_A.id]);

    await priority.onSelect(
      [PROJECT_A.id],
      optionLabelled(priority, PRIORITY_LABEL_NONE),
      { clear: vi.fn(), retain: vi.fn() }
    );

    expect(mocks.updatePriority).toHaveBeenCalledWith({
      projectId: PROJECT_A.id,
      priority: null,
    });
  });

  it("reports a partial run in one warning and keeps only the failed Project selected", async () => {
    mocks.updatePriority.mockImplementation(
      ({ projectId }: { projectId: string }) =>
        projectId === PROJECT_B.id
          ? Promise.reject(new Error("write failed"))
          : Promise.resolve(undefined)
    );
    const priority = renderPriorityAction([PROJECT_A.id, PROJECT_B.id]);
    const selection = { clear: vi.fn(), retain: vi.fn() };

    const applied = await priority.onSelect(
      [PROJECT_A.id, PROJECT_B.id],
      optionLabelled(priority, PRIORITY_LABELS[Priority.Low]),
      selection
    );

    expect(applied).toBe(false);
    expect(mocks.updatePriority).toHaveBeenCalledTimes(2);
    expect(mocks.toastWarning).toHaveBeenCalledExactlyOnceWith(
      `Updated 1 of 2 items to ${PRIORITY_LABELS[Priority.Low]}. 1 failed.`
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(selection.retain).toHaveBeenCalledWith([PROJECT_B.id]);
    expect(selection.clear).not.toHaveBeenCalled();
  });

  it("offers a Project priority inverse using the Project endpoint", async () => {
    mocks.undoEnabled = true;
    mocks.updatePriority.mockResolvedValue(undefined);
    const priority = renderPriorityAction([PROJECT_A.id]);
    await priority.onSelect(
      [PROJECT_A.id],
      optionLabelled(priority, PRIORITY_LABELS[Priority.Low]),
      { clear: vi.fn(), retain: vi.fn() }
    );
    lastToastAction(mocks.toastSuccess).onClick();
    expect(mocks.runUndo).toHaveBeenCalledWith(
      expect.objectContaining({
        calls: [
          expect.objectContaining({
            method: UndoApiMethod.Put,
            path: `/projects/${PROJECT_A.id}`,
            body: {
              priority: PROJECT_A.priority,
              expectedPriority: Priority.Low,
            },
          }),
        ],
      })
    );
  });

  it("sets one favorite state for a mixed Project selection", async () => {
    const { result } = renderHook(() =>
      useProjectIndexBulkActions({
        projects: [PROJECT_A, PROJECT_B],
        selectedIds: new Set([PROJECT_A.id, PROJECT_B.id]),
      })
    );
    const favorite = result.current.actions.find(
      (action) => action.id === ArtifactBulkAction.ChangeFavorite
    );
    if (favorite?.kind !== "command") {
      throw new Error("Expected the Project favorite action");
    }

    favorite.onSelect([PROJECT_A.id, PROJECT_B.id], {
      clear: vi.fn(),
      retain: vi.fn(),
    });

    await vi.waitFor(() =>
      expect(mocks.favorite).toHaveBeenCalledWith(PROJECT_B.id)
    );
    expect(mocks.favorite).toHaveBeenCalledTimes(1);
    expect(mocks.unfavorite).not.toHaveBeenCalled();
  });
});

function renderPriorityAction(
  selectedIds: readonly string[]
): Extract<TableBulkActionDescriptor, { kind: "picker" }> {
  const { result } = renderHook(() =>
    useProjectIndexBulkActions({
      projects: [PROJECT_A, PROJECT_B],
      selectedIds: new Set(selectedIds),
    })
  );
  const priority = result.current.actions.find(
    (action) => action.id === BULK_PRIORITY_ACTION_ID
  );
  if (priority?.kind !== "picker") {
    throw new Error("Expected the Project priority picker");
  }
  return priority;
}

function optionLabelled(
  picker: Extract<TableBulkActionDescriptor, { kind: "picker" }>,
  label: string
): TableBulkActionOption {
  const option = picker.options.find((candidate) => candidate.label === label);
  if (!option) {
    throw new Error(`Expected a ${label} option`);
  }
  return option;
}

function project(id: string, name: string): ProjectWithDetails {
  const now = new Date("2026-10-21T00:00:00Z");
  return {
    assigneeId: null,
    codebaseSummary: null,
    completionPercentage: 0,
    createdAt: now,
    createdById: "33333333-3333-4333-8333-333333333333",
    description: null,
    id,
    lastIndexedAt: null,
    name,
    organizationId: "44444444-4444-4444-8444-444444444444",
    priority: null,
    settings: {},
    slug: null,
    sortOrder: null,
    status: ProjectStatus.InProgress,
    targetDate: null,
    teams: [],
    updatedAt: now,
  };
}

function renderHook<T>(callback: () => T) {
  return renderQueryHook(callback, { wrapper: createWrapper() });
}
