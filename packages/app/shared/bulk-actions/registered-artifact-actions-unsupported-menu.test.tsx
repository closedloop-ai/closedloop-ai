// @vitest-environment jsdom

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import {
  TableBulkActionMenu,
  TableBulkActions,
  TableBulkActionUndo,
  type TableBulkPickerDescriptor,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { registeredArtifactDescriptors } from "./registered-artifact-actions";

const BRANCH_ONE = "11111111-1111-4111-8111-111111111111";
const BRANCH_TWO = "22222222-2222-4222-8222-222222222222";
const ACTION_LABEL = "TEST ONLY: Change status";
const OPTION_NAME_PATTERN = /TEST ONLY: (Backlog|Done)/;
const OPTIONS = [
  { id: "backlog", label: "TEST ONLY: Backlog" },
  { id: "done", label: "TEST ONLY: Done" },
];

function statusPresentation(
  overrides: Partial<TableBulkPickerDescriptor> = {}
): TableBulkPickerDescriptor {
  return {
    emptyLabel: "TEST ONLY: none",
    icon: <span aria-hidden="true" />,
    id: ArtifactBulkAction.ChangeStatus,
    kind: "picker",
    label: ACTION_LABEL,
    onSelect: vi.fn(),
    options: OPTIONS,
    railRender: ({ selectOption }) => (
      <TableBulkActionMenu
        icon={<span aria-hidden="true" />}
        label={ACTION_LABEL}
        options={OPTIONS}
        selectOption={selectOption}
      />
    ),
    undo: TableBulkActionUndo.NotImplemented,
    ...overrides,
  };
}

function renderBranchesOnly(presentation: TableBulkPickerDescriptor) {
  const execute = vi.fn().mockResolvedValue({
    results: [batchItemApplied(BRANCH_ONE)],
    transactionIds: [],
  });
  const [descriptor] = registeredArtifactDescriptors({
    entries: [
      { id: ArtifactBulkAction.ChangeStatus, supportedIds: [], execute },
    ],
    presentations: { [ArtifactBulkAction.ChangeStatus]: presentation },
    favoriteIds: new Set(),
    users: [],
    onCommitted: vi.fn(),
  });
  if (!descriptor) {
    throw new Error("Expected a status descriptor");
  }
  render(
    <TooltipProvider>
      <TableBulkActions
        actions={[descriptor]}
        rowIds={[BRANCH_ONE, BRANCH_TWO]}
        selection={{ clear: vi.fn(), retain: vi.fn() }}
      />
    </TooltipProvider>
  );
  return execute;
}

function openFallback() {
  const trigger = screen.getByRole("button", { name: ACTION_LABEL });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(trigger);
}

describe("a picker with no supported selected row", () => {
  it("opens the same menu as the supported case, with the default picker's options and apply path", async () => {
    const execute = renderBranchesOnly(statusPresentation());
    fireEvent.keyDown(screen.getByRole("button", { name: ACTION_LABEL }), {
      key: "ArrowDown",
    });
    const items = await screen.findAllByRole("menuitem");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(items.map((item) => item.textContent)).toEqual(
      OPTIONS.map((option) => option.label)
    );
    fireEvent.click(items[1] as HTMLElement);
    await waitFor(() => expect(execute).toHaveBeenCalledWith("done"));
  });

  it("applies exactly what the default popover applies when a pick is made", async () => {
    const withoutMenu = renderBranchesOnly(
      statusPresentation({ railRender: undefined })
    );
    openFallback();
    const popoverItems = await screen.findAllByRole("button", {
      name: OPTION_NAME_PATTERN,
    });
    expect(popoverItems.map((item) => item.textContent)).toEqual(
      OPTIONS.map((option) => option.label)
    );
    fireEvent.click(popoverItems[1] as HTMLElement);
    await waitFor(() => expect(withoutMenu).toHaveBeenCalledWith("done"));
  });

  it("is disabled while the action is pending, as the default trigger is", () => {
    renderBranchesOnly(statusPresentation({ isPending: true }));
    expect(screen.getByRole("button", { name: ACTION_LABEL })).toBeDisabled();
  });

  it("keeps the popover for a picker with a search field", () => {
    renderBranchesOnly(
      statusPresentation({
        search: { label: "TEST ONLY: Search", placeholder: "TEST ONLY: Find" },
      })
    );
    fireEvent.click(screen.getByRole("button", { name: ACTION_LABEL }));
    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
