// @vitest-environment jsdom

import {
  TableBulkActionMenu,
  type TableBulkActionOption,
} from "@closedloop-ai/design-system/components/ui/table-bulk-actions";
import { TooltipProvider } from "@closedloop-ai/design-system/components/ui/tooltip";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const OPTIONS: TableBulkActionOption[] = [
  { id: "backlog", label: "Backlog" },
  { id: "done", label: "Done" },
];
const TRIGGER_NAME = "Status";
const DONE_ITEM_NAME = "Done";

function renderMenu(
  selectOption: (option: TableBulkActionOption) => Promise<boolean>
) {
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
}

function openMenu() {
  fireEvent.keyDown(screen.getByRole("button", { name: TRIGGER_NAME }), {
    key: "ArrowDown",
  });
}

describe("TableBulkActionMenu selection", () => {
  it("keeps the menu open for a retry when the batch does not apply", async () => {
    const selectOption = vi.fn().mockResolvedValue(false);
    renderMenu(selectOption);
    openMenu();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: DONE_ITEM_NAME })
    );

    await waitFor(() => expect(selectOption).toHaveBeenCalledWith(OPTIONS[1]));
    expect(screen.getAllByRole("menuitem")).toHaveLength(OPTIONS.length);
    fireEvent.click(screen.getByRole("menuitem", { name: DONE_ITEM_NAME }));
    await waitFor(() => expect(selectOption).toHaveBeenCalledTimes(2));
  });

  it("closes the menu once the batch applies", async () => {
    const selectOption = vi.fn().mockResolvedValue(true);
    renderMenu(selectOption);
    openMenu();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: DONE_ITEM_NAME })
    );

    await waitFor(() => expect(selectOption).toHaveBeenCalledWith(OPTIONS[1]));
    await waitFor(() =>
      expect(screen.queryAllByRole("menuitem")).toHaveLength(0)
    );
  });

  it("applies the first item when ArrowDown opens the menu and Enter is pressed", async () => {
    const selectOption = vi.fn().mockResolvedValue(true);
    renderMenu(selectOption);
    openMenu();
    await screen.findAllByRole("menuitem");
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });

    await waitFor(() => expect(selectOption).toHaveBeenCalledWith(OPTIONS[0]));
  });

  it("ignores a second pick while the first is still pending, then allows a retry after a false result", async () => {
    let settle: (applied: boolean) => void = () => undefined;
    const selectOption = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          settle = resolve;
        })
    );
    renderMenu(selectOption);
    openMenu();
    const [first] = await screen.findAllByRole("menuitem");
    fireEvent.click(first as HTMLElement);
    fireEvent.click(screen.getAllByRole("menuitem")[1] as HTMLElement);

    expect(selectOption).toHaveBeenCalledTimes(1);
    settle(false);
    await waitFor(() =>
      expect(screen.getAllByRole("menuitem")[1]).not.toHaveAttribute(
        "data-disabled"
      )
    );
    fireEvent.click(screen.getAllByRole("menuitem")[1] as HTMLElement);
    expect(selectOption).toHaveBeenCalledTimes(2);
  });
});
