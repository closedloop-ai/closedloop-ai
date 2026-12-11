import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import { Priority } from "@repo/api/src/types/common";
import {
  type BranchesDataSource,
  createHttpBranchesDataSource,
} from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import {
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkActionDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BULK_PRIORITY_ACTION_ID } from "../../../documents/components/table/bulk-priority-picker";
import { artifactFavoriteKeys } from "../../../documents/hooks/artifact-favorite-keys";
import { branchRow } from "../../lib/__tests__/branch-row-fixture";
import { useBranchesRegisteredBulkActions } from "../use-branches-registered-bulk-actions";
import { inertBranchesDataSource } from "./branch-detail-page.fixtures";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

afterEach(() => {
  vi.clearAllMocks();
});

const CLOUD = branchRow({
  id: "branch-cloud",
  artifactId: "artifact-cloud",
  priority: Priority.Low,
});
const LOCAL = branchRow({ id: "branch-local", priority: null });
const UNKNOWN = branchRow({ id: "branch-unknown" });
const URGENT = PRIORITY_LABELS[Priority.Urgent];

describe("Branches bulk Change Priority (ISS-13164)", () => {
  it("ISS-13590 sends each row's PATCH /branches/:id body without a bulk receipt, through the HTTP source", async () => {
    const patched: { path: string; body: unknown }[] = [];
    const source = createHttpBranchesDataSource({
      get: () => Promise.reject(new Error("TEST ONLY: no reads")),
      patch: <T,>(path: string, body: unknown) => {
        patched.push({ path, body });
        return Promise.resolve({} as T);
      },
    });
    const harness = mountOver(source);

    await choose(priorityPicker(harness, [CLOUD, LOCAL]), [CLOUD, LOCAL]);

    expect(patched).toEqual([
      {
        path: "/branches/artifact-cloud",
        body: { priority: Priority.Urgent, expectedPriority: Priority.Low },
      },
      {
        path: `/branches/${LOCAL.id}`,
        body: { priority: Priority.Urgent, expectedPriority: null },
      },
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      bulkFieldUpdatedMessage(2, URGENT),
      expect.anything()
    );
  });

  it("writes each row through the Branches data source, to artifactId ?? id", async () => {
    const harness = mount();

    await choose(priorityPicker(harness, [CLOUD, LOCAL]), [CLOUD, LOCAL]);

    expect(harness.updatePriority.mock.calls).toEqual([
      [
        "artifact-cloud",
        {
          priority: Priority.Urgent,
          expectedPriority: Priority.Low,
        },
      ],
      [
        LOCAL.id,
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

  it("asks before a mixed selection, writes the writable row and keeps the skipped one selected", async () => {
    const harness = mount();
    const picker = priorityPicker(harness, [CLOUD, UNKNOWN]);
    const selection = selectionControls();

    act(() => {
      picker.onSelect(
        [CLOUD.id, UNKNOWN.id],
        option(picker, URGENT),
        selection
      );
    });
    expect(harness.updatePriority).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", {
        name: approvedMixedBulkActionCopy({
          actionLabel: picker.label,
          applicableRows: [{ id: CLOUD.id, kind: ArtifactBulkKind.Branch }],
          execute: () => Promise.resolve(true),
          inapplicableRows: [],
          selectedRows: [],
        }).proceedLabel,
      })
    );

    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
    expect(harness.updatePriority.mock.calls.map(([id]) => id)).toEqual([
      "artifact-cloud",
    ]);
    expect(toast.success).toHaveBeenCalledWith(
      bulkFieldUpdatedMessage(1, URGENT),
      expect.anything()
    );
    expect(selection.retain).toHaveBeenCalledWith([UNKNOWN.id]);
  });

  it("raises one partial message for a mixed result and keeps the applied row", async () => {
    const harness = mount({ refuse: [LOCAL.id] });
    const selection = selectionControls();

    await choose(
      priorityPicker(harness, [CLOUD, LOCAL]),
      [CLOUD, LOCAL],
      selection
    );

    expect(toast.warning).toHaveBeenCalledOnce();
    expect(toast.warning).toHaveBeenCalledWith(
      bulkFieldPartialMessage(1, 1, URGENT),
      expect.anything()
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(harness.updatePriority.mock.calls.map(([id]) => id)).toEqual([
      "artifact-cloud",
      LOCAL.id,
    ]);
    expect(selection.retain).toHaveBeenCalledWith([LOCAL.id]);
  });

  it("undoes each applied row back to its own previous priority", async () => {
    const harness = mount();
    await choose(priorityPicker(harness, [CLOUD, LOCAL]), [CLOUD, LOCAL]);
    harness.updatePriority.mockClear();

    act(() => {
      lastToastAction(vi.mocked(toast.success)).onClick();
    });

    await waitFor(() =>
      expect(harness.updatePriority).toHaveBeenCalledTimes(2)
    );
    expect(harness.updatePriority).toHaveBeenCalledWith("artifact-cloud", {
      priority: Priority.Low,
      expectedPriority: Priority.Urgent,
    });
    expect(harness.updatePriority).toHaveBeenCalledWith(LOCAL.id, {
      priority: null,
      expectedPriority: Priority.Urgent,
    });
  });

  it("offers no Change Priority on a read-only list", () => {
    const harness = mount({ readOnly: true });
    expect(actionIds(harness, [CLOUD])).not.toContain(BULK_PRIORITY_ACTION_ID);
  });
});

type MountedActions = {
  actions: (rows: readonly BranchRow[]) => readonly TableBulkActionDescriptor[];
};

type Harness = MountedActions & {
  updatePriority: ReturnType<typeof vi.fn>;
};

function mount({
  readOnly = false,
  refuse = [],
}: {
  readOnly?: boolean;
  refuse?: readonly string[];
} = {}): Harness {
  const updatePriority = vi.fn(
    (id: string, input: UpdateArtifactPriorityRequest) =>
      refuse.includes(id)
        ? Promise.reject(new Error("TEST ONLY: refused"))
        : Promise.resolve({ id, priority: input.priority })
  );
  const source = { ...inertBranchesDataSource(), updatePriority };
  return { ...mountOver(source, readOnly), updatePriority };
}

function mountOver(
  source: BranchesDataSource,
  readOnly = false
): MountedActions {
  const seen: {
    actions?: ReturnType<typeof useBranchesRegisteredBulkActions>["actions"];
  } = {};
  function Host() {
    const result = useBranchesRegisteredBulkActions(
      [CLOUD, LOCAL, UNKNOWN],
      readOnly
    );
    seen.actions = result.actions;
    return <>{result.confirmationDialog}</>;
  }
  render(
    <AppCoreStoryProviders queryData={[[artifactFavoriteKeys.list(), []]]}>
      <BranchesDataSourceProvider dataSource={source}>
        <Host />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return {
    actions: (rows) => {
      if (!seen.actions) {
        throw new Error("Expected registered Branches actions");
      }
      return typeof seen.actions === "function"
        ? seen.actions(rows)
        : seen.actions;
    },
  };
}

function actionIds(
  harness: MountedActions,
  rows: readonly BranchRow[]
): readonly string[] {
  return harness.actions(rows).map((action) => action.id);
}

function priorityPicker(
  harness: MountedActions,
  rows: readonly BranchRow[]
): Extract<TableBulkActionDescriptor, { kind: "picker" }> {
  const picker = harness
    .actions(rows)
    .find((action) => action.id === BULK_PRIORITY_ACTION_ID);
  if (picker?.kind !== "picker") {
    throw new Error("Expected the Change Priority picker");
  }
  return picker;
}

async function choose(
  picker: Extract<TableBulkActionDescriptor, { kind: "picker" }>,
  rows: readonly BranchRow[],
  selection: TableBulkSelectionControls = selectionControls()
): Promise<void> {
  const urgent = picker.options.find((option) => option.label === URGENT);
  if (!urgent) {
    throw new Error("Expected the Urgent option");
  }
  await act(async () => {
    await picker.onSelect(
      rows.map((row) => row.id),
      urgent,
      selection
    );
  });
}

function selectionControls() {
  return { clear: vi.fn(), retain: vi.fn() };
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
