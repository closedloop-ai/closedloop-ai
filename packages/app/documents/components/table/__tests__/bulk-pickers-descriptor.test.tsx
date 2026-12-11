import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  BatchItemFailureCode,
  type BatchMutationResponse,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  DocumentStatusMutationErrorCode,
  DocumentStatusMutationOperation,
} from "@repo/api/src/types/document-status-mutation";
import { TagColor, type TagSummary } from "@repo/api/src/types/tag";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { ApiError } from "@repo/app/shared/api/api-error";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { appliedTagMessage } from "@repo/app/tags/lib/bulk-tag-labels";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { useBulkStatusAction } from "../bulk-status-picker";
import { DocumentsBulkActions } from "../documents-bulk-actions";

const BATCH_UPDATE_STATUS = vi.hoisted(() => vi.fn());
const BATCH_UPDATE_STATUS_ASYNC = vi.hoisted(() => vi.fn());
const BATCH_APPLY_TAG = vi.hoisted(() => vi.fn());
const BATCH_UPDATE_PRIORITY = vi.hoisted(() => vi.fn());
const FEATURE_FLAGS = vi.hoisted(() => new Map<string, boolean>());
const TOAST_ERROR = vi.hoisted(() => vi.fn());
const TOAST_SUCCESS = vi.hoisted(() => vi.fn());
const TOAST_WARNING = vi.hoisted(() => vi.fn());
const TAGS = vi.hoisted(() => ({
  value: [] as TagSummary[],
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({
    isPending: false,
    mutate: BATCH_UPDATE_PRIORITY,
    mutateAsync: (input: unknown) =>
      new Promise<BatchMutationResponse>((resolve, reject) =>
        BATCH_UPDATE_PRIORITY(input, { onSuccess: resolve, onError: reject })
      ),
  }),
  useBatchUpdateStatus: () => ({
    isPending: false,
    mutate: BATCH_UPDATE_STATUS,
    mutateAsync: BATCH_UPDATE_STATUS_ASYNC,
  }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => FEATURE_FLAGS.get(key) ?? false,
  useFeatureFlagEnabledOptional: (key: string) =>
    FEATURE_FLAGS.get(key) ?? false,
}));
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: TOAST_ERROR, success: TOAST_SUCCESS, warning: TOAST_WARNING },
}));

const SELECTED_IDS = ["doc-1", "doc-2"];
const STATUS_TRIGGER = /^Change Status$/;
const TAG_TRIGGER = /^Add Tag$/;
const PRIORITY_TRIGGER = /^Change Priority$/;
const HIGH_PRIORITY_OPTION = /^High$/;
const PARTIAL_DRAFT_SENTENCE =
  /^Updated 1 of 2 items to .*Draft.*\. 1 failed\.$/;
const DRAFT_OPTION = /Draft/;
const TAG_OPTION = /Needs review/;

function Harness({
  rowIds = SELECTED_IDS,
  selectedRows = SELECTED_IDS.map((id) => makeArtifact({ id })),
  selection,
}: {
  rowIds?: readonly string[];
  selectedRows?: DocumentRowData[];
  selection: TableBulkSelectionControls;
}) {
  return (
    <AppCoreStoryProviders
      apiRoutes={[
        { method: "GET", path: "/tags", respond: () => TAGS.value },
        {
          method: "POST",
          path: "/entity-tags/batch/v2",
          respond: ({ body }) => {
            const input = tagBatchInputSchema.parse(body);
            return new Promise((resolve, reject) =>
              BATCH_APPLY_TAG(body, {
                onSuccess: ({ appliedCount }: { appliedCount: number }) =>
                  resolve({
                    results: input.entityIds.map(batchItemApplied),
                    appliedCount,
                  }),
                onError: reject,
              })
            );
          },
        },
      ]}
    >
      <DocumentsBulkActions
        onClear={selection.clear}
        onRetain={selection.retain}
        rowIds={rowIds}
        selectedRows={selectedRows}
      />
    </AppCoreStoryProviders>
  );
}

describe("the project table's bulk pickers as descriptors", () => {
  beforeEach(() => {
    BATCH_UPDATE_STATUS.mockReset();
    BATCH_UPDATE_STATUS_ASYNC.mockReset();
    BATCH_APPLY_TAG.mockReset();
    BATCH_UPDATE_PRIORITY.mockReset();
    FEATURE_FLAGS.clear();
    TOAST_ERROR.mockReset();
    TOAST_SUCCESS.mockReset();
    TOAST_WARNING.mockReset();
    TAGS.value = [{ id: "tag-1", name: "Needs review", color: TagColor.Blue }];
    BATCH_UPDATE_STATUS_ASYNC.mockImplementation(
      (input: unknown) =>
        new Promise<BatchMutationResponse>((resolve, reject) =>
          BATCH_UPDATE_STATUS(input, { onSuccess: resolve, onError: reject })
        )
    );
  });

  it("orders an Issues-only menu by the issue lifecycle (ISS-13633)", () => {
    const { result } = renderHook(() =>
      useBulkStatusAction(
        SELECTED_IDS.map((id) =>
          makeArtifact({
            id,
            type: DocumentType.Feature,
            status: IssueStatus.Todo,
          })
        ),
        SELECTED_IDS
      )
    );
    expect(result.current?.options.map((option) => option.id)).toEqual([
      IssueStatus.Triage,
      IssueStatus.Backlog,
      IssueStatus.Todo,
      IssueStatus.InProgress,
      IssueStatus.InReview,
      IssueStatus.Blocked,
      IssueStatus.Done,
      IssueStatus.Canceled,
    ]);
  });

  it("renders both actions from ONE descriptor list", () => {
    render(<Harness selection={{ clear: vi.fn(), retain: vi.fn() }} />);

    expect(screen.getByRole("button", { name: STATUS_TRIGGER })).toBeVisible();
    expect(screen.getByRole("button", { name: TAG_TRIGGER })).toBeVisible();
  });

  it("offers priority beside status", () => {
    render(<Harness selection={{ clear: vi.fn(), retain: vi.fn() }} />);
    expect(
      screen.getByRole("button", { name: PRIORITY_TRIGGER })
    ).toBeVisible();
    expect(screen.getByRole("button", { name: STATUS_TRIGGER })).toBeVisible();
  });

  it("sends the status batch exactly the selected row ids", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    render(<Harness selection={{ clear, retain: vi.fn() }} />);

    await user.click(screen.getByRole("button", { name: STATUS_TRIGGER }));
    await user.click(
      await screen.findByRole("menuitem", { name: DRAFT_OPTION })
    );

    await waitFor(() => expect(BATCH_UPDATE_STATUS).toHaveBeenCalledTimes(1));
    expect(BATCH_UPDATE_STATUS.mock.calls[0]?.[0]).toMatchObject({
      documentIds: SELECTED_IDS,
    });
    expect(clear).not.toHaveBeenCalled();
  });

  it("clears the selection only once the status batch reports success", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    BATCH_UPDATE_STATUS.mockImplementation(
      (
        _input: unknown,
        handlers: { onSuccess: (response: BatchMutationResponse) => void }
      ) =>
        handlers.onSuccess({
          results: SELECTED_IDS.map((id) => batchItemApplied(id)),
        })
    );
    render(<Harness selection={{ clear, retain: vi.fn() }} />);

    await user.click(screen.getByRole("button", { name: STATUS_TRIGGER }));
    await user.click(
      await screen.findByRole("menuitem", { name: DRAFT_OPTION })
    );

    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it("keeps only failed rows selected after a partial status update", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    const retain = vi.fn();
    BATCH_UPDATE_STATUS.mockImplementation(
      (
        _input: unknown,
        handlers: { onSuccess: (response: BatchMutationResponse) => void }
      ) =>
        handlers.onSuccess({
          results: [
            batchItemApplied(SELECTED_IDS[0] ?? ""),
            batchItemFailed(
              SELECTED_IDS[1] ?? "",
              BatchItemFailureCode.StaleStatus
            ),
          ],
        })
    );
    render(<Harness selection={{ clear, retain }} />);

    await user.click(screen.getByRole("button", { name: STATUS_TRIGGER }));
    await user.click(
      await screen.findByRole("menuitem", { name: DRAFT_OPTION })
    );

    await waitFor(() => expect(retain).toHaveBeenCalledWith([SELECTED_IDS[1]]));
    expect(clear).not.toHaveBeenCalled();
    expect(TOAST_WARNING).toHaveBeenCalledOnce();
    expect(TOAST_WARNING.mock.calls[0]?.[0]).toMatch(PARTIAL_DRAFT_SENTENCE);
    expect(TOAST_ERROR).not.toHaveBeenCalled();
  });

  it("uses stale-write copy when the selected rows changed before the batch finished", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    BATCH_UPDATE_STATUS.mockImplementation(
      (_input: unknown, handlers: { onError: (error: unknown) => void }) =>
        handlers.onError(
          new ApiError("stale", 409, {
            code: DocumentStatusMutationErrorCode.StaleStatus,
          })
        )
    );
    render(<Harness selection={{ clear, retain: vi.fn() }} />);

    await user.click(screen.getByRole("button", { name: STATUS_TRIGGER }));
    await user.click(
      await screen.findByRole("menuitem", { name: DRAFT_OPTION })
    );

    await waitFor(() =>
      expect(TOAST_ERROR).toHaveBeenCalledWith(
        "Could not update all items because the selection changed. Refresh and try again."
      )
    );
    expect(clear).not.toHaveBeenCalled();
  });

  it("names itself as the bulk surface on the priority batch", async () => {
    const user = userEvent.setup();
    render(<Harness selection={{ clear: vi.fn(), retain: vi.fn() }} />);

    await user.click(
      screen.getAllByRole("button", {
        name: PRIORITY_TRIGGER,
      })[0] as HTMLElement
    );
    await user.click(
      await screen.findByRole("menuitem", { name: HIGH_PRIORITY_OPTION })
    );

    await waitFor(() => expect(BATCH_UPDATE_PRIORITY).toHaveBeenCalledTimes(1));
    expect(BATCH_UPDATE_PRIORITY.mock.calls[0]?.[0]).toEqual({
      documentIds: SELECTED_IDS,
      priority: Priority.High,
      surface: ArtifactStatusEditSurface.Bulk,
    });
  });

  it("keeps only failed rows selected after a partial priority update", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    const retain = vi.fn();
    BATCH_UPDATE_PRIORITY.mockImplementation(
      (
        _input: unknown,
        handlers: { onSuccess: (response: BatchMutationResponse) => void }
      ) =>
        handlers.onSuccess({
          results: [
            batchItemApplied(SELECTED_IDS[0] ?? ""),
            batchItemFailed(
              SELECTED_IDS[1] ?? "",
              BatchItemFailureCode.StalePriority
            ),
          ],
        })
    );
    render(<Harness selection={{ clear, retain }} />);

    await user.click(screen.getByRole("button", { name: PRIORITY_TRIGGER }));
    await user.click(
      await screen.findByRole("menuitem", { name: HIGH_PRIORITY_OPTION })
    );

    await waitFor(() => expect(retain).toHaveBeenCalledWith([SELECTED_IDS[1]]));
    expect(clear).not.toHaveBeenCalled();
    expect(TOAST_WARNING).toHaveBeenCalledOnce();
    expect(TOAST_WARNING.mock.calls[0]?.[0]).toBe(
      `Updated 1 of 2 items to ${PRIORITY_LABELS[Priority.High]}. 1 failed.`
    );
    expect(TOAST_ERROR).not.toHaveBeenCalled();
  });

  it("omits status when the universal champion sees explicit bulk denial", () => {
    const denied = makeArtifact({
      statusMutation: {
        allowedStatuses: [DocumentStatus.Draft],
        expectedStatusByIdField: "expectedStatusById",
        expectedStatusField: "expectedStatus",
        permissions: {
          [DocumentStatusMutationOperation.Bulk]: false,
          [DocumentStatusMutationOperation.Single]: true,
        },
      },
    });

    render(
      <Harness
        rowIds={[denied.id]}
        selectedRows={[denied]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    expect(
      screen.queryByRole("button", { name: STATUS_TRIGGER })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: TAG_TRIGGER })).toBeVisible();

    const { result } = renderHook(() =>
      useBulkStatusAction([denied], [denied.id], {
        preservePageAction: true,
      })
    );
    expect(result.current?.applicableIds).toEqual([]);
    if (result.current?.kind !== "picker") {
      throw new Error("Expected page-capability status picker");
    }
    expect(result.current.options.length).toBeGreaterThan(0);
  });

  it("keeps the page status picker but filters choices by applicable-row capability", () => {
    const applicable = makeArtifact({
      id: "doc-1",
      statusMutation: mutationCapability([DocumentStatus.Draft]),
    });
    const denied = makeArtifact({
      id: "doc-2",
      statusMutation: {
        ...mutationCapability([DocumentStatus.Approved]),
        permissions: {
          [DocumentStatusMutationOperation.Bulk]: false,
          [DocumentStatusMutationOperation.Single]: true,
        },
      },
    });
    const { result } = renderHook(() =>
      useBulkStatusAction([applicable, denied], [applicable.id, denied.id], {
        preservePageAction: true,
      })
    );

    expect(result.current?.applicableIds).toEqual([applicable.id]);
    expect(result.current?.options.map((option) => option.id)).toEqual([
      DocumentStatus.Draft,
    ]);
    expect(result.current?.options.map((option) => option.id)).not.toContain(
      IssueStatus.InProgress
    );
  });

  it("uses the status mutation hook for registry execution", async () => {
    const row = makeArtifact({
      id: "doc-1",
      statusMutation: mutationCapability([DocumentStatus.Draft]),
    });
    const response = { results: [batchItemApplied(row.id)] };
    BATCH_UPDATE_STATUS_ASYNC.mockResolvedValue(response);
    const { result } = renderHook(() =>
      useBulkStatusAction([row], [row.id], { preservePageAction: true })
    );
    if (!result.current) {
      throw new Error("Expected page status picker");
    }

    await expect(
      result.current.executeForRegistry([row.id], DocumentStatus.Draft)
    ).resolves.toEqual(response);
    expect(BATCH_UPDATE_STATUS_ASYNC).toHaveBeenCalledWith({
      documentIds: [row.id],
      status: DocumentStatus.Draft,
      surface: ArtifactStatusEditSurface.Bulk,
    });
    expect(BATCH_UPDATE_STATUS).not.toHaveBeenCalled();
  });

  it("omits status for a mixed selection containing a non-document row", () => {
    const document = makeArtifact({ id: "doc-1" });
    const single = render(
      <Harness
        rowIds={[document.id]}
        selectedRows={[document]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );
    expect(screen.getByRole("button", { name: STATUS_TRIGGER })).toBeVisible();
    single.unmount();

    render(
      <Harness
        rowIds={["doc-1", "branch-1"]}
        selectedRows={[document]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    expect(
      screen.queryByRole("button", { name: STATUS_TRIGGER })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: TAG_TRIGGER })).toBeVisible();
    expect(BATCH_UPDATE_STATUS).not.toHaveBeenCalled();
  });

  it("omits status when any selected row has unrecognized raw evidence", () => {
    render(
      <Harness
        selectedRows={[
          makeArtifact({ id: "doc-1" }),
          { ...makeArtifact({ id: "doc-2" }), rawStatus: "future-state" },
        ]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    expect(
      screen.queryByRole("button", { name: STATUS_TRIGGER })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: TAG_TRIGGER })).toBeVisible();
  });

  it("offers only the producer-authorized bulk targets", async () => {
    const user = userEvent.setup();
    const row = makeArtifact({
      statusMutation: mutationCapability([DocumentStatus.Draft]),
    });
    render(
      <Harness
        rowIds={[row.id]}
        selectedRows={[row]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    await user.click(screen.getByRole("button", { name: STATUS_TRIGGER }));
    expect(
      await screen.findByRole("menuitem", { name: "Drafting" })
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitem", {
        name: artifactStatusLabel(
          documentStatusFacet(DocumentType.Prd, DocumentStatus.Approved)
        ),
      })
    ).not.toBeInTheDocument();
  });

  it("omits the action when selected rows have no common allowed target", () => {
    const first = makeArtifact({
      id: "doc-1",
      statusMutation: mutationCapability([DocumentStatus.Draft]),
    });
    const second = makeArtifact({
      id: "doc-2",
      statusMutation: mutationCapability([DocumentStatus.Approved]),
    });
    render(
      <Harness
        selectedRows={[first, second]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    expect(
      screen.queryByRole("button", { name: STATUS_TRIGGER })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: TAG_TRIGGER })).toBeVisible();
  });

  it("sends the tag batch exactly the selected row ids", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        rowIds={["doc-9"]}
        selectedRows={[makeArtifact({ id: "doc-9" })]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    );

    await user.click(screen.getByRole("button", { name: TAG_TRIGGER }));
    await user.click(await screen.findByRole("button", { name: TAG_OPTION }));

    await waitFor(() => expect(BATCH_APPLY_TAG).toHaveBeenCalledTimes(1));
    expect(BATCH_APPLY_TAG.mock.calls[0]?.[0]).toMatchObject({
      entityIds: ["doc-9"],
      tagId: "tag-1",
    });
  });

  it.each([0, 2])(
    "keeps the selection and closes the picker once a tag write reports %i applied",
    async (appliedCount) => {
      const user = userEvent.setup();
      const clear = vi.fn();
      const retain = vi.fn();
      BATCH_APPLY_TAG.mockImplementation(
        (
          _input: unknown,
          handlers: { onSuccess: (result: { appliedCount: number }) => void }
        ) => handlers.onSuccess({ appliedCount })
      );
      render(<Harness selection={{ clear, retain }} />);

      await user.click(screen.getByRole("button", { name: TAG_TRIGGER }));
      await user.click(await screen.findByRole("button", { name: TAG_OPTION }));

      await waitFor(() =>
        expect(TOAST_SUCCESS).toHaveBeenCalledWith(
          appliedTagMessage(TAGS.value[0]?.name ?? "", appliedCount),
          ...(appliedCount > 0
            ? [{ action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }]
            : [])
        )
      );
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: TAG_OPTION })).toBeNull()
      );
      expect(clear).not.toHaveBeenCalled();
      expect(retain).not.toHaveBeenCalled();
    }
  );

  it("keeps the selection and the open picker when the tag write is rejected", async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    const retain = vi.fn();
    BATCH_APPLY_TAG.mockImplementation(
      (_input: unknown, handlers: { onError: (error: unknown) => void }) =>
        handlers.onError(new ApiError("Forbidden", 403))
    );
    render(<Harness selection={{ clear, retain }} />);

    await user.click(screen.getByRole("button", { name: TAG_TRIGGER }));
    await user.click(await screen.findByRole("button", { name: TAG_OPTION }));

    await waitFor(() => expect(BATCH_APPLY_TAG).toHaveBeenCalledTimes(1));
    expect(clear).not.toHaveBeenCalled();
    expect(retain).not.toHaveBeenCalled();
    expect(TOAST_SUCCESS).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: TAG_OPTION })).toBeVisible();
  });

  it("says there are no tags rather than opening an empty list", async () => {
    const user = userEvent.setup();
    TAGS.value = [];
    render(<Harness selection={{ clear: vi.fn(), retain: vi.fn() }} />);

    await user.click(screen.getByRole("button", { name: TAG_TRIGGER }));

    expect(await screen.findByText("No tags available")).toBeVisible();
    expect(screen.queryByRole("button", { name: TAG_OPTION })).toBe(null);
  });
});

function mutationCapability(allowedStatuses: DocumentStatus[]) {
  return {
    allowedStatuses,
    expectedStatusByIdField: "expectedStatusById" as const,
    expectedStatusField: "expectedStatus" as const,
    permissions: {
      [DocumentStatusMutationOperation.Bulk]: true,
      [DocumentStatusMutationOperation.Single]: true,
    },
  };
}

const tagBatchInputSchema = z.object({ entityIds: z.array(z.string()) });
