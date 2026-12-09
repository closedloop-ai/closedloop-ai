import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  BatchItemFailureCode,
  type BatchMutationResponse,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import { Priority } from "@repo/api/src/types/common";
import { Status } from "@repo/api/src/types/result";
import {
  AgentSessionCapability,
  type AgentSessionsDataSource,
  createHttpAgentSessionsDataSource,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkActionDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BULK_PRIORITY_ACTION_ID } from "../../../../documents/components/table/bulk-priority-picker";
import { inertAgentSessionsDataSource } from "../../../data-source/__tests__/inert-agent-sessions-data-source";
import {
  createAgentSessionListItemFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { useSessionsRegisteredBulkActions } from "../use-sessions-registered-bulk-actions";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const LOW = createSessionTableRowFixture({ id: "low", priority: Priority.Low });
const UNSET = createSessionTableRowFixture({ id: "unset", priority: null });
const LOCKED = createSessionTableRowFixture({
  id: "locked",
  priority: Priority.High,
});
const UNKNOWN = unknownPriorityRow();
const URGENT = PRIORITY_LABELS[Priority.Urgent];

describe("Sessions bulk Change Priority (ISS-13164)", () => {
  it("writes each row through the Sessions data source, not the artifact batch route", async () => {
    const harness = mount();
    const picker = priorityPicker(harness, [LOW, UNSET]);

    await choose(picker, URGENT, [LOW.id, UNSET.id]);

    expect(harness.updatePriority.mock.calls).toEqual([
      [
        LOW.id,
        {
          priority: Priority.Urgent,
          expectedPriority: Priority.Low,
        },
      ],
      [
        UNSET.id,
        {
          priority: Priority.Urgent,
          expectedPriority: null,
        },
      ],
    ]);
    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.success).toHaveBeenCalledWith(
      bulkFieldUpdatedMessage(2, URGENT),
      expect.anything()
    );
  });

  it("skips a row whose priority cell is read-only and writes the rest", async () => {
    const harness = mount();
    const selected = [LOW, LOCKED, UNKNOWN];
    const picker = priorityPicker(harness, selected);

    act(() => {
      picker.onSelect(
        selected.map((row) => row.id),
        option(picker, URGENT),
        selectionControls()
      );
    });
    fireEvent.click(
      await screen.findByRole("button", {
        name: approvedMixedBulkActionCopy({
          actionLabel: picker.label,
          applicableRows: [{ id: LOW.id, kind: "session" }],
          execute: () => Promise.resolve(true),
          inapplicableRows: [],
          selectedRows: [],
        }).proceedLabel,
      })
    );

    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(harness.updatePriority.mock.calls.map(([id]) => id)).toEqual([
      LOW.id,
    ]);
  });

  it("raises one partial message for a mixed result and keeps the applied row", async () => {
    const harness = mount({ refuse: [UNSET.id] });
    const picker = priorityPicker(harness, [LOW, UNSET]);
    const selection = selectionControls();

    await choose(picker, URGENT, [LOW.id, UNSET.id], selection);

    expect(toast.warning).toHaveBeenCalledOnce();
    expect(toast.warning).toHaveBeenCalledWith(
      bulkFieldPartialMessage(1, 1, URGENT),
      expect.anything()
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(harness.updatePriority.mock.calls.map(([id]) => id)).toEqual([
      LOW.id,
      UNSET.id,
    ]);
    expect(selection.retain).toHaveBeenCalledWith([UNSET.id]);
  });

  it("undoes each applied row back to its own previous priority", async () => {
    const harness = mount();
    const picker = priorityPicker(harness, [LOW, UNSET]);
    await choose(picker, URGENT, [LOW.id, UNSET.id]);
    harness.updatePriority.mockClear();

    await act(async () => {
      lastToastAction(vi.mocked(toast.success)).onClick();
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(harness.updatePriority).toHaveBeenCalledTimes(2)
    );
    expect(harness.updatePriority).toHaveBeenCalledWith(LOW.id, {
      priority: Priority.Low,
      expectedPriority: Priority.Urgent,
    });
    expect(harness.updatePriority).toHaveBeenCalledWith(UNSET.id, {
      priority: null,
      expectedPriority: Priority.Urgent,
    });
  });

  it("ISS-14342 AC-14342-1 commits the run in one POST to the batch priority route with the bulk receipt and no PATCH, through the HTTP source", async () => {
    const http = httpSource(() =>
      Promise.resolve({
        results: [batchItemApplied(LOW.id), batchItemApplied(UNSET.id)],
        transactionId: "TEST ONLY: transaction",
      })
    );
    const picker = priorityPicker(mountOver(http.source), [LOW, UNSET]);

    await choose(picker, URGENT, [LOW.id, UNSET.id]);

    expect(http.posted).toEqual([
      {
        path: `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        body: {
          kind: BatchPriorityArtifactKind.Session,
          documentIds: [LOW.id, UNSET.id],
          expectedPriorityById: { [LOW.id]: Priority.Low, [UNSET.id]: null },
          priority: Priority.Urgent,
          surface: ArtifactStatusEditSurface.Bulk,
        },
      },
    ]);
    expect(http.patched).toEqual([]);
    expect(toast.success).toHaveBeenCalledWith(
      bulkFieldUpdatedMessage(2, URGENT),
      expect.anything()
    );
  });

  it("ISS-14342 AC-14342-5 holds Change Priority pending while the batch write is in flight", async () => {
    const answer = createDeferred<BatchMutationResponse>();
    const harness = mountOver(httpSource(() => answer.promise).source);
    const picker = priorityPicker(harness, [LOW, UNSET]);
    expect(picker.isPending).toBe(false);

    let run: Promise<unknown> | undefined;
    act(() => {
      run = Promise.resolve(
        picker.onSelect(
          [LOW.id, UNSET.id],
          option(picker, URGENT),
          selectionControls()
        )
      );
    });
    await waitFor(() =>
      expect(priorityPicker(harness, [LOW, UNSET]).isPending).toBe(true)
    );

    await act(async () => {
      answer.resolve({
        results: [batchItemApplied(LOW.id), batchItemApplied(UNSET.id)],
        transactionId: "TEST ONLY: transaction",
      });
      await run;
    });
    expect(priorityPicker(harness, [LOW, UNSET]).isPending).toBe(false);
  });

  it("ISS-14342 AC-14342-1 reports the batch route's per-item refusal as a partial run and keeps that row selected", async () => {
    const http = httpSource(() =>
      Promise.resolve({
        results: [
          batchItemApplied(LOW.id),
          batchItemFailed(UNSET.id, BatchItemFailureCode.StalePriority),
        ],
        transactionId: "TEST ONLY: transaction",
      })
    );
    const picker = priorityPicker(mountOver(http.source), [LOW, UNSET]);
    const selection = selectionControls();

    await choose(picker, URGENT, [LOW.id, UNSET.id], selection);

    expect(toast.warning).toHaveBeenCalledWith(
      bulkFieldPartialMessage(1, 1, URGENT),
      expect.anything()
    );
    expect(selection.retain).toHaveBeenCalledWith([UNSET.id]);
    expect(http.patched).toEqual([]);
  });

  it("ISS-14342 AC-14342-2 falls back to one PATCH per row with no receipt surface when an older API refuses the kind key", async () => {
    const http = httpSource(() => Promise.reject(olderApiKindRefusal()));
    const picker = priorityPicker(mountOver(http.source), [LOW, UNSET]);

    await choose(picker, URGENT, [LOW.id, UNSET.id]);

    expect(http.posted).toHaveLength(1);
    expect(http.patched).toEqual([
      {
        path: `/agent-sessions/${LOW.id}`,
        body: { priority: Priority.Urgent, expectedPriority: Priority.Low },
      },
      {
        path: `/agent-sessions/${UNSET.id}`,
        body: { priority: Priority.Urgent, expectedPriority: null },
      },
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      bulkFieldUpdatedMessage(2, URGENT),
      expect.anything()
    );
  });

  it("ISS-14342 AC-14342-2 writes no row when the batch route answers a 400 that is not the older API's kind refusal", async () => {
    const refusals = [
      new ApiError("TEST ONLY: another refusal", Status.BadRequest, {
        data: { success: false, error: "TEST ONLY: another refusal" },
      }),
      new ApiError(OLDER_API_KIND_REFUSAL_MESSAGE, Status.BadRequest, {
        code: "TEST_ONLY_CODE",
        data: {
          success: false,
          error: OLDER_API_KIND_REFUSAL_MESSAGE,
          code: "TEST_ONLY_CODE",
        },
      }),
      new ApiError(OLDER_API_KIND_REFUSAL_MESSAGE, Status.BadRequest),
    ];
    for (const refusal of refusals) {
      cleanup();
      const http = httpSource(() => Promise.reject(refusal));
      const picker = priorityPicker(mountOver(http.source), [LOW, UNSET]);

      await choose(picker, URGENT, [LOW.id, UNSET.id]);

      expect(http.posted).toHaveLength(1);
      expect(http.patched).toEqual([]);
    }
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ISS-14342 AC-14342-2 writes no row when the batch route fails with a status other than 400", async () => {
    const http = httpSource(() =>
      Promise.reject(new ApiError("TEST ONLY: server error", Status.Error))
    );
    const picker = priorityPicker(mountOver(http.source), [LOW, UNSET]);

    await choose(picker, URGENT, [LOW.id, UNSET.id]);

    expect(http.posted).toHaveLength(1);
    expect(http.patched).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ISS-14342 AC-14342-4 writes a selection one row over the batch limit with one PATCH per row and no POST", async () => {
    const rows = Array.from(
      { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
      (_, index) =>
        createSessionTableRowFixture({
          id: `over-limit-${index}`,
          priority: Priority.Low,
        })
    );
    const http = httpSource(() =>
      Promise.reject(new Error("TEST ONLY: the batch route is not called"))
    );
    const ids = rows.map((row) => row.id);
    const picker = priorityPicker(mountOver(http.source, rows), rows);

    await choose(picker, URGENT, ids);

    expect(http.posted).toEqual([]);
    expect(http.patched.map((patch) => patch.path)).toEqual(
      ids.map((id) => `/agent-sessions/${id}`)
    );
    expect(http.patched[0]?.body).toEqual({
      priority: Priority.Urgent,
      expectedPriority: Priority.Low,
    });
  });

  it("ISS-14342 AC-14342-3 writes each row through a source that has no batch commit", async () => {
    const harness = mount();
    const picker = priorityPicker(harness, [LOW, UNSET]);

    await choose(picker, URGENT, [LOW.id, UNSET.id]);

    expect(harness.updatePriority.mock.calls.map(([id]) => id)).toEqual([
      LOW.id,
      UNSET.id,
    ]);
  });

  it("offers no Change Priority when the source cannot write a priority", () => {
    const harness = mount({ writable: false });
    expect(harness.actions([LOW]).map((action) => action.id)).not.toContain(
      BULK_PRIORITY_ACTION_ID
    );
  });
});

type MountedActions = {
  actions: (
    rows: readonly SessionTableRow[]
  ) => readonly TableBulkActionDescriptor[];
};

type Harness = MountedActions & {
  updatePriority: ReturnType<typeof vi.fn>;
};

function mount({
  refuse = [],
  writable = true,
}: {
  refuse?: readonly string[];
  writable?: boolean;
} = {}): Harness {
  const updatePriority = vi.fn((id: string) =>
    refuse.includes(id)
      ? Promise.reject(new Error("TEST ONLY: refused"))
      : Promise.resolve()
  );
  const source = {
    ...inertAgentSessionsDataSource("test"),
    capabilitiesForSession: (id: string) => ({
      [AgentSessionCapability.ActivityPage]: true,
      [AgentSessionCapability.Collaborators]: true,
      [AgentSessionCapability.CustomFieldValues]: true,
      [AgentSessionCapability.EventsPage]: true,
      [AgentSessionCapability.LinkedArtifacts]: true,
      [AgentSessionCapability.Rename]: true,
      [AgentSessionCapability.SessionInvocationTree]: true,
      [AgentSessionCapability.UpdatePriority]: id !== LOCKED.id,
    }),
    ...(writable ? { updatePriority } : {}),
  };
  return { ...mountOver(source), updatePriority };
}

const OLDER_API_KIND_REFUSAL_MESSAGE = 'Unrecognized key: "kind"';

function olderApiKindRefusal(): ApiError {
  return new ApiError(OLDER_API_KIND_REFUSAL_MESSAGE, Status.BadRequest, {
    data: { success: false, error: OLDER_API_KIND_REFUSAL_MESSAGE },
  });
}

function httpSource(post: () => Promise<BatchMutationResponse>) {
  const patched: { path: string; body: unknown }[] = [];
  const posted: { path: string; body: unknown }[] = [];
  const postAnswer = vi.fn();
  postAnswer.mockImplementation((path: string, body: unknown) => {
    posted.push({ path, body });
    return post();
  });
  const source = createHttpAgentSessionsDataSource({
    get: () => Promise.reject(new Error("TEST ONLY: no reads")),
    patch: <T,>(path: string, body: unknown) => {
      patched.push({ path, body });
      return Promise.resolve({} as T);
    },
    post: postAnswer,
  });
  return { patched, posted, source };
}

function mountOver(
  source: AgentSessionsDataSource,
  rows: readonly SessionTableRow[] = [LOW, UNSET, LOCKED, UNKNOWN]
): MountedActions {
  const seen: { actions?: MountedActions["actions"] } = {};
  function Host() {
    const result = useSessionsRegisteredBulkActions({
      items: rows.map((row) =>
        createAgentSessionListItemFixture({ id: row.id })
      ),
      tagActions: [],
    });
    if (typeof result.actions === "function") {
      seen.actions = result.actions;
    }
    return <>{result.confirmationDialog}</>;
  }
  render(
    <AppCoreStoryProviders
      enabledFlags={[ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]}
      queryData={[[projectKeys.list({ teamId: undefined }), []]]}
    >
      <AgentSessionsDataSourceProvider dataSource={source}>
        <Host />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return {
    actions: (rows) => {
      if (!seen.actions) {
        throw new Error("Expected registered Sessions actions");
      }
      return seen.actions(rows);
    },
  };
}

function priorityPicker(
  harness: MountedActions,
  rows: readonly SessionTableRow[]
): Extract<TableBulkActionDescriptor, { kind: "picker" }> {
  const picker = harness
    .actions(rows)
    .find((action) => action.id === BULK_PRIORITY_ACTION_ID);
  if (picker?.kind !== "picker") {
    throw new Error("Expected the Change Priority picker");
  }
  return picker;
}

function option(
  picker: Extract<TableBulkActionDescriptor, { kind: "picker" }>,
  label: string
) {
  const found = picker.options.find((candidate) => candidate.label === label);
  if (!found) {
    throw new Error(`Expected the ${label} option`);
  }
  return found;
}

async function choose(
  picker: Extract<TableBulkActionDescriptor, { kind: "picker" }>,
  label: string,
  rowIds: readonly string[],
  selection: TableBulkSelectionControls = selectionControls()
): Promise<void> {
  await act(async () => {
    await picker.onSelect(rowIds, option(picker, label), selection);
  });
}

function selectionControls() {
  return { clear: vi.fn(), retain: vi.fn() };
}

function unknownPriorityRow(): SessionTableRow {
  const row = createSessionTableRowFixture({ id: "unknown" });
  Reflect.deleteProperty(row, "priority");
  return row;
}
