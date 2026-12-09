// @vitest-environment jsdom

import { BulkTagPicker } from "@repo/app/tags/components/bulk-tag-picker";
import {
  TableBulkActionMenu,
  type TableBulkActionOption,
  TableBulkActions,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeleteConfirmationDialog } from "../components/delete-confirmation-dialog";
import { shouldClearArtifactSelectionFromPointerTarget } from "../components/generic-artifact-surface/preview/components/artifact-selection-dismissal";

const OPTIONS: TableBulkActionOption[] = [
  { id: "backlog", label: "TEST ONLY: Backlog" },
  { id: "done", label: "TEST ONLY: Done" },
];
const TRIGGER_NAME = "TEST ONLY: Status";
const DELETE_TITLE = "TEST ONLY: Delete";

describe("TableBulkActionMenu inside an artifact list selection", () => {
  it("is not a dismissal target, so a pick still acts on the held selection", async () => {
    const selectOption = vi.fn().mockResolvedValue(true);
    render(
      <TooltipProvider>
        <TableBulkActionMenu
          icon={<span aria-hidden="true" />}
          label={TRIGGER_NAME}
          options={OPTIONS}
          selectOption={selectOption}
        />
      </TooltipProvider>
    );
    fireEvent.keyDown(screen.getByRole("button", { name: TRIGGER_NAME }), {
      key: "ArrowDown",
    });
    const item = await screen.findByRole("menuitem", {
      name: OPTIONS[1]?.label,
    });

    expect(shouldClearArtifactSelectionFromPointerTarget(item)).toBe(false);
    fireEvent.click(item);
    await waitFor(() => expect(selectOption).toHaveBeenCalledWith(OPTIONS[1]));
  });
});

describe("bulk bar layers inside an artifact list selection", () => {
  it("keeps the selection for a press in the shared picker popover", async () => {
    render(
      <TooltipProvider>
        <TableBulkActions
          actions={[
            {
              emptyLabel: "TEST ONLY: No matches",
              icon: <span aria-hidden="true" />,
              id: "test-picker",
              kind: "picker",
              label: TRIGGER_NAME,
              onSelect: vi.fn().mockResolvedValue(true),
              options: OPTIONS,
              undo: TableBulkActionUndo.NotImplemented,
            },
          ]}
          rowIds={["one", "two"]}
          selection={{ clear: vi.fn(), retain: vi.fn() }}
        />
      </TooltipProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: TRIGGER_NAME }));
    const option = await screen.findByRole("button", {
      name: OPTIONS[0]?.label,
    });

    expect(shouldClearArtifactSelectionFromPointerTarget(option)).toBe(false);
  });

  it("keeps the selection for a press in the bulk tag picker", async () => {
    render(
      <TooltipProvider>
        <BulkTagPicker
          isPending={false}
          onOpenChange={vi.fn()}
          onSelect={vi.fn().mockResolvedValue(true)}
          open
          options={OPTIONS}
        />
      </TooltipProvider>
    );
    const option = await screen.findByRole("button", {
      name: OPTIONS[0]?.label,
    });

    expect(shouldClearArtifactSelectionFromPointerTarget(option)).toBe(false);
  });

  it("keeps the selection for a press on the delete confirmation", async () => {
    render(
      <DeleteConfirmationDialog
        itemName="TEST ONLY: 2 items"
        onConfirm={vi.fn().mockResolvedValue(true)}
        onOpenChange={vi.fn()}
        open
        title={DELETE_TITLE}
      />
    );
    const dialog = await screen.findByRole("dialog");

    expect(shouldClearArtifactSelectionFromPointerTarget(dialog)).toBe(false);
  });
});
