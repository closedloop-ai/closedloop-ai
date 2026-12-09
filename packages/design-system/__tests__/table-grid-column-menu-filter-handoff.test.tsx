import { ColumnOptionsMenu } from "@closedloop-ai/design-system/components/ui/table-grid-column-menu";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

function Host({ onSort }: { onSort: () => void }) {
  const target = useRef<HTMLInputElement>(null);
  return (
    <>
      <ColumnOptionsMenu
        actions={{
          onFilter: () => setTimeout(() => target.current?.focus(), 0),
        }}
        columnId="owner"
        filterable
        label="Owner"
        onSort={onSort}
        sortable
        sortDir="asc"
      />
      <input aria-label="Host filter panel" ref={target} />
    </>
  );
}

function openMenu() {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Owner column options" }),
    { button: 0, ctrlKey: false }
  );
}

describe("ColumnOptionsMenu Filter handoff", () => {
  it("leaves focus where the host's Filter handler put it", async () => {
    render(<Host onSort={vi.fn()} />);
    openMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: "Filter" }));

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("textbox", { name: "Host filter panel" })
      )
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Host filter panel" })
    );
  });

  it("still returns focus to its trigger for every other item", async () => {
    render(<Host onSort={vi.fn()} />);
    openMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: "Sort ascending" }));

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Owner column options" })
      )
    );
  });
});
