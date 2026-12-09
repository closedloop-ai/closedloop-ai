import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import type { BranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { BRANCH_PRIORITY_COLUMN_ID } from "@repo/app/branches/lib/branch-column-view-model";
import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import {
  BULK_PRIORITY_ACTION_LABEL,
  bulkFieldUpdatedMessage,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { approvedMixedBulkActionCopy } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { PriorityDrop } from "@repo/app/shared/lib/priority-group-drop";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { branchRow } from "../../lib/__tests__/branch-row-fixture";
import { BranchesPriorityDropScope } from "../branches-priority-drop";
import { inertBranchesDataSource } from "./branch-detail-page.fixtures";

const GROUPED_BY_PRIORITY: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  secondary: {
    ...EMPTY_TABLE_GROUPING.secondary,
    fieldId: BRANCH_PRIORITY_COLUMN_ID,
  },
};

function renderScope(
  source: BranchesDataSource,
  {
    readOnly = false,
    rowsMovedBy = (row) => [row],
  }: {
    readOnly?: boolean;
    rowsMovedBy?: (row: BranchRow) => readonly BranchRow[];
  } = {}
) {
  const seen: { drop: PriorityDrop<BranchRow> | undefined } = {
    drop: undefined,
  };
  render(
    <AppCoreStoryProviders>
      <QueryClientProvider client={new QueryClient()}>
        <BranchesDataSourceProvider dataSource={source}>
          <BranchesPriorityDropScope
            grouping={GROUPED_BY_PRIORITY}
            readOnly={readOnly}
            rowsMovedBy={rowsMovedBy}
          >
            {(drop) => {
              seen.drop = drop;
              return null;
            }}
          </BranchesPriorityDropScope>
        </BranchesDataSourceProvider>
      </QueryClientProvider>
    </AppCoreStoryProviders>
  );
  return seen;
}

describe("BranchesPriorityDropScope", () => {
  it("writes the Priority band's value to the branch's artifact", async () => {
    const updatePriority = vi.fn().mockResolvedValue({});
    const seen = renderScope({
      ...inertBranchesDataSource(),
      updatePriority,
    });
    const row = branchRow({
      artifactId: "artifact-1",
      id: "branch-1",
      priority: Priority.Low,
    });
    expect(seen.drop?.canDragRow(row)).toBe(true);
    seen.drop?.onGroupDrop(
      row,
      { items: [row], key: "repo", label: "repo" },
      { items: [], key: Priority.High, label: Priority.High }
    );
    await waitFor(() => expect(updatePriority).toHaveBeenCalledTimes(1));
    expect(updatePriority).toHaveBeenCalledWith(
      "artifact-1",
      expect.objectContaining({
        expectedPriority: Priority.Low,
        priority: Priority.High,
      })
    );
  });

  it("offers no drop on a read-only list or a source that cannot write", () => {
    const writable = {
      ...inertBranchesDataSource(),
      updatePriority: vi.fn(),
    };
    expect(renderScope(writable, { readOnly: true }).drop).toBeUndefined();
    expect(renderScope(inertBranchesDataSource()).drop).toBeUndefined();
  });

  it("shows no handle on a row whose producer omitted its priority", () => {
    const seen = renderScope({
      ...inertBranchesDataSource(),
      updatePriority: vi.fn(),
    });
    const unknown = branchRow({ id: "unknown" });
    Reflect.deleteProperty(unknown, "priority");
    expect(seen.drop?.canDragRow(unknown)).toBe(false);
  });
});

describe("BranchesPriorityDropScope with a mixed selection", () => {
  const dragged = branchRow({
    artifactId: "artifact-dragged",
    branchName: "agent/dragged",
    id: "dragged",
    priority: Priority.Low,
  });
  const second = branchRow({
    artifactId: "artifact-second",
    branchName: "agent/second",
    id: "second",
    priority: null,
  });
  const primary = { items: [dragged, second], key: "repo", label: "repo" };
  const highBand = { items: [], key: Priority.High, label: Priority.High };

  function unknownRow(): BranchRow {
    const row = branchRow({
      artifactId: "artifact-unknown",
      branchName: "agent/unknown",
      id: "unknown",
    });
    Reflect.deleteProperty(row, "priority");
    return row;
  }

  function mixedDrop() {
    const updatePriority = vi.fn().mockResolvedValue({});
    const unknown = unknownRow();
    const seen = renderScope(
      { ...inertBranchesDataSource(), updatePriority },
      { rowsMovedBy: () => [dragged, unknown] }
    );
    act(() => seen.drop?.onGroupDrop(dragged, primary, highBand));
    const bulk = (row: BranchRow) => ({
      id: row.id,
      kind: ArtifactBulkKind.Branch,
      label: row.branchName,
    });
    const copy = approvedMixedBulkActionCopy({
      actionLabel: BULK_PRIORITY_ACTION_LABEL,
      applicableRows: [bulk(dragged)],
      execute: () => Promise.resolve(true),
      inapplicableRows: [bulk(unknown)],
      selectedRows: [bulk(dragged), bulk(unknown)],
    });
    return { copy, unknown, updatePriority };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens the dialog naming Change Priority and the branch that cannot take it, writing nothing yet", () => {
    const { copy, unknown, updatePriority } = mixedDrop();
    expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(unknown.branchName);
    expect(updatePriority).not.toHaveBeenCalled();
  });

  it("writes only the branch that can take it on confirm and reports it with the priority's label", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const { copy, updatePriority } = mixedDrop();
    fireEvent.click(screen.getByRole("button", { name: copy.proceedLabel }));
    await waitFor(() =>
      expect(success).toHaveBeenCalledExactlyOnceWith(
        bulkFieldUpdatedMessage(1, PRIORITY_LABELS[Priority.High])
      )
    );
    expect(updatePriority).toHaveBeenCalledTimes(1);
    expect(updatePriority.mock.calls[0]).toEqual(
      expect.arrayContaining([dragged.artifactId])
    );
  });

  it("writes nothing when the dialog is dismissed", () => {
    const { updatePriority } = mixedDrop();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(updatePriority).not.toHaveBeenCalled();
  });

  it("shows no dialog when every moved branch can take the priority", async () => {
    const updatePriority = vi.fn().mockResolvedValue({});
    const seen = renderScope(
      { ...inertBranchesDataSource(), updatePriority },
      { rowsMovedBy: () => [dragged, second] }
    );
    act(() => seen.drop?.onGroupDrop(dragged, primary, highBand));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(updatePriority).toHaveBeenCalledTimes(2));
  });
});
