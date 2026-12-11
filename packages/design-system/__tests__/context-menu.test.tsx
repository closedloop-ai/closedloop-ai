import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/context-menu";
import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  PINNED_LEAD_CONTEXT_MENU_OPEN_TINT_CLASS,
  ROW_CONTEXT_MENU_OPEN_TINT_CLASS,
} from "@closedloop-ai/design-system/lib/grid-table-pin";
import { GRID_TABLE_V2_LONG_PRESS_MS } from "@closedloop-ai/design-system/lib/grid-table-v2-constants";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROWS = [
  { id: "a", name: "Alpha", actions: ["Rename", "Archive"] },
  { id: "b", name: "Beta", actions: [] },
];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Target({ longPress }: { longPress?: boolean }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger longPress={longPress}>
        <div data-testid="target">
          <button type="button">Focusable</button>
          <input aria-label="Editable" />
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Rename</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function Grid({
  mode = "expanded",
  onRowClick,
  onToggle,
}: {
  mode?: "compact" | "expanded";
  onRowClick?: () => void;
  onToggle?: () => void;
} = {}) {
  return (
    <GridTableV2
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(200px, 1fr)"
      items={ROWS}
      leadingLabel="Name"
      mode={mode}
      onRowClick={onRowClick}
      onRowSelectionToggle={onToggle}
      renderCell={() => null}
      renderLead={(row) => <span>{row.name}</span>}
      renderRowContextMenu={(row) =>
        row.actions.length === 0
          ? null
          : row.actions.map((label) => (
              <ContextMenuItem key={label}>{label}</ContextMenuItem>
            ))
      }
    />
  );
}

function row(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${id}"]`
  );
  if (!element) {
    throw new Error(`Expected row ${id}`);
  }
  return element;
}

describe("ContextMenu", () => {
  it("opens a menu of menuitems at a right click", () => {
    render(<Target />);
    fireEvent.contextMenu(screen.getByTestId("target"), {
      clientX: 40,
      clientY: 60,
    });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Rename" })
    ).toBeInTheDocument();
  });

  it.each([
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the ContextMenu key", { key: "ContextMenu" }],
  ])("opens from %s on a focused descendant", (_name, key) => {
    render(<Target />);
    const focusable = screen.getByRole("button", { name: "Focusable" });
    focusable.focus();
    fireEvent.keyDown(focusable, key);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("ignores F10 without Shift", () => {
    render(<Target />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Focusable" }), {
      key: "F10",
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves an editable target the browser's own menu", () => {
    render(<Target />);
    const input = screen.getByRole("textbox", { name: "Editable" });
    const notPrevented = fireEvent.contextMenu(input);
    fireEvent.keyDown(input, { key: "ContextMenu" });
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not open on a touch long-press on an editable target", () => {
    vi.useFakeTimers();
    render(<Target longPress />);
    fireEvent.pointerDown(screen.getByRole("textbox", { name: "Editable" }), {
      clientX: 4,
      clientY: 4,
      pointerId: 1,
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not open on a touch long-press when longPress is false", () => {
    vi.useFakeTimers();
    render(<Target longPress={false} />);
    fireEvent.pointerDown(screen.getByTestId("target"), {
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("GridTableV2 renderRowContextMenu", () => {
  it("opens the row's own items on a right click", () => {
    render(<Grid />);
    fireEvent.contextMenu(row("a"));
    const items = screen
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    expect(items).toEqual(["Rename", "Archive"]);
  });

  it("marks the right-clicked row while its menu is open, leaving its own data-state alone", () => {
    render(<Grid />);
    expect(row("a")).toHaveAttribute("data-context-menu", "closed");
    fireEvent.contextMenu(row("a"));
    expect(row("a")).toHaveAttribute("data-context-menu", "open");
    expect(row("a")).not.toHaveAttribute("data-state");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(row("a")).toHaveAttribute("data-context-menu", "closed");
  });

  it("keeps the open-row tint keyed to the attribute the primitive emits", () => {
    render(<Grid />);
    fireEvent.contextMenu(row("a"));
    const state = row("a").getAttribute("data-context-menu");
    expect(ROW_CONTEXT_MENU_OPEN_TINT_CLASS).toContain(
      `data-[context-menu=${state}]`
    );
    expect(PINNED_LEAD_CONTEXT_MENU_OPEN_TINT_CLASS).toContain(
      `group-data-[context-menu=${state}]`
    );
    expect(row("a")).toHaveClass(ROW_CONTEXT_MENU_OPEN_TINT_CLASS);
  });

  it.each(["compact", "expanded"] as const)(
    "opens the row's menu on a touch long-press in the %s layout, leaving selection as it is",
    (mode) => {
      vi.useFakeTimers();
      const onRowClick = vi.fn();
      const onToggle = vi.fn();
      render(<Grid mode={mode} onRowClick={onRowClick} onToggle={onToggle} />);
      fireEvent.pointerDown(row("a"), {
        clientX: 4,
        clientY: 4,
        pointerId: 1,
        pointerType: "touch",
      });
      act(() => {
        vi.advanceTimersByTime(GRID_TABLE_V2_LONG_PRESS_MS);
      });
      fireEvent.pointerUp(row("a"), { pointerId: 1, pointerType: "touch" });
      fireEvent.click(row("a"));
      expect(
        screen.getAllByRole("menuitem").map((item) => item.textContent)
      ).toEqual(["Rename", "Archive"]);
      expect(onToggle).not.toHaveBeenCalled();
      expect(onRowClick).not.toHaveBeenCalled();
    }
  );

  it("keeps a wide-layout long-press when a re-render mid-hold hands a fresh toggle callback", () => {
    vi.useFakeTimers();
    const view = render(<Grid mode="expanded" onToggle={() => undefined} />);
    fireEvent.pointerDown(row("a"), {
      clientX: 4,
      clientY: 4,
      pointerId: 1,
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(GRID_TABLE_V2_LONG_PRESS_MS / 2);
    });
    view.rerender(<Grid mode="expanded" onToggle={() => undefined} />);
    act(() => {
      vi.advanceTimersByTime(GRID_TABLE_V2_LONG_PRESS_MS / 2);
    });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent)
    ).toEqual(["Rename", "Archive"]);
  });

  it("still selects a row with no menu on a touch long-press", () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    render(<Grid mode="compact" onToggle={onToggle} />);
    fireEvent.pointerDown(row("b"), {
      clientX: 4,
      clientY: 4,
      pointerId: 1,
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(GRID_TABLE_V2_LONG_PRESS_MS);
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens from Shift+F10 on a focused cell of the row", () => {
    render(<Grid />);
    const cell = row("a").querySelector<HTMLElement>("[data-grid-lead-cell]");
    if (!cell) {
      throw new Error("Expected the lead cell");
    }
    act(() => cell.focus());
    fireEvent.keyDown(cell, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("gives a row with no items no menu, so the browser's menu shows", () => {
    render(<Grid />);
    const notPrevented = fireEvent.contextMenu(row("b"));
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
