import {
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  COLUMN_RESIZE_KEYBOARD_STEP_PX,
  MIN_COLUMN_WIDTH_PX,
} from "@closedloop-ai/design-system/lib/column-order";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; owner: string };

const ROWS: Row[] = [{ id: "r1", name: "Alpha", owner: "ana" }];
const COLUMNS: GridTableV2Column[] = [{ id: "owner", label: "Owner" }];
const NAVIGABLE_COLUMNS: GridTableV2Column[] = [
  ...COLUMNS,
  { id: "other", label: "Other" },
];

const SCROLLER_TEST_ID = "grid-scroller";
const ANY_RESIZE_HANDLE = /^Resize Owner column,/;
const LEAD_RESIZE_HANDLE = /^Resize Name column,/;
const LEAD_WIDTH_PX = 240;
const STATES_A_WIDTH = /pixels wide/;

const EMULATED_ARROW_SCROLL_PX = 40;

type ArrowScrollEmulator = {
  arrowsSeen: number;
  stop: () => void;
};

function emulateBrowserArrowScroll(
  container: HTMLElement
): ArrowScrollEmulator {
  const emulator: ArrowScrollEmulator = {
    arrowsSeen: 0,
    stop: () => undefined,
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return;
    }
    emulator.arrowsSeen += 1;
    if (event.defaultPrevented) {
      return;
    }
    container.scrollLeft +=
      event.key === "ArrowRight"
        ? EMULATED_ARROW_SCROLL_PX
        : -EMULATED_ARROW_SCROLL_PX;
  };
  document.addEventListener("keydown", onKeyDown);
  emulator.stop = () => document.removeEventListener("keydown", onKeyDown);
  return emulator;
}

function ResizableGrid({
  initialWidthPx = 200,
  leadResizable = false,
  navigableHeaderCells = false,
  onResize,
}: {
  initialWidthPx?: number;
  leadResizable?: boolean;
  navigableHeaderCells?: boolean;
  onResize?: (columnId: string, widthPx: number) => void;
}) {
  const [widthPx, setWidthPx] = useState(initialWidthPx);
  return (
    <div data-testid={SCROLLER_TEST_ID}>
      <GridTableV2<Row>
        columns={navigableHeaderCells ? NAVIGABLE_COLUMNS : COLUMNS}
        columnWidths={{ owner: widthPx }}
        getRowId={(row) => row.id}
        gridTemplateColumns={`minmax(200px, 1fr) ${widthPx}px${navigableHeaderCells ? " 120px" : ""}`}
        items={ROWS}
        leadingColumnWidth={leadResizable ? LEAD_WIDTH_PX : undefined}
        leadingLabel="Name"
        navigableHeaderCells={navigableHeaderCells}
        onColumnWidthChange={(columnId, nextWidthPx) => {
          onResize?.(columnId, nextWidthPx);
          setWidthPx(nextWidthPx);
        }}
        onLeadingColumnWidthChange={leadResizable ? vi.fn() : undefined}
        renderCell={(_columnId, row) => row.owner}
        renderLead={(row) => <span>{row.name}</span>}
      />
    </div>
  );
}

function resizeHandle(): HTMLElement {
  return screen.getByRole("button", { name: ANY_RESIZE_HANDLE });
}

describe("ISS-8068 AC1 — arrow keys resize the focused column", () => {
  it("grows the column one step on ArrowRight", () => {
    const onResize = vi.fn();
    render(<ResizableGrid onResize={onResize} />);

    fireEvent.keyDown(resizeHandle(), { key: "ArrowRight" });

    expect(onResize).toHaveBeenCalledWith("owner", 216);
  });

  it("shrinks the column one step on ArrowLeft", () => {
    const onResize = vi.fn();
    render(<ResizableGrid onResize={onResize} />);

    fireEvent.keyDown(resizeHandle(), { key: "ArrowLeft" });

    expect(onResize).toHaveBeenCalledWith("owner", 184);
  });

  it("steps again from the width it just committed", () => {
    const onResize = vi.fn();
    render(<ResizableGrid onResize={onResize} />);

    fireEvent.keyDown(resizeHandle(), { key: "ArrowRight" });
    fireEvent.keyDown(resizeHandle(), { key: "ArrowRight" });

    expect(onResize).toHaveBeenLastCalledWith("owner", 232);
  });

  it("lands on the shared floor instead of collapsing the column", () => {
    const justAboveFloor =
      MIN_COLUMN_WIDTH_PX + COLUMN_RESIZE_KEYBOARD_STEP_PX - 1;
    const onResize = vi.fn();
    render(
      <ResizableGrid initialWidthPx={justAboveFloor} onResize={onResize} />
    );

    fireEvent.keyDown(resizeHandle(), { key: "ArrowLeft" });

    expect(onResize).toHaveBeenCalledWith("owner", 60);
    expect(justAboveFloor).toBeGreaterThan(60);
  });

  it("names the floor once the column is sitting on it", () => {
    render(<ResizableGrid initialWidthPx={60} />);

    expect(
      screen.getByRole("button", {
        name: "Resize Owner column, 60 pixels wide, minimum, use arrow keys",
      })
    ).toBeInTheDocument();
  });

  it("does not claim a minimum for a column above the floor", () => {
    render(<ResizableGrid initialWidthPx={200} />);

    expect(
      screen.getByRole("button", {
        name: "Resize Owner column, 200 pixels wide, use arrow keys",
      })
    ).toBeInTheDocument();
  });

  it("ignores a key that is not a horizontal arrow", () => {
    const onResize = vi.fn();
    render(<ResizableGrid onResize={onResize} />);

    fireEvent.keyDown(resizeHandle(), { key: "ArrowDown" });
    fireEvent.keyDown(resizeHandle(), { key: "a" });

    expect(onResize).not.toHaveBeenCalled();
  });
});

describe("ISS-9452 — a resize key belongs to its focused header control", () => {
  it("keeps the same button focused through both arrows and another resize", () => {
    const onResize = vi.fn();
    render(<ResizableGrid navigableHeaderCells onResize={onResize} />);
    const handle = resizeHandle();
    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    const emulator = emulateBrowserArrowScroll(scroller);
    handle.focus();

    try {
      expect(fireEvent.keyDown(handle, { key: "ArrowRight" })).toBe(false);
      expect(onResize).toHaveBeenLastCalledWith("owner", 216);
      expect(document.activeElement).toBe(handle);
      expect(handle.getAttribute("aria-label")).toBe(
        "Resize Owner column, 216 pixels wide, use arrow keys"
      );

      expect(fireEvent.keyDown(handle, { key: "ArrowLeft" })).toBe(false);
      expect(onResize).toHaveBeenLastCalledWith("owner", 200);
      expect(document.activeElement).toBe(handle);
      expect(handle.getAttribute("aria-label")).toBe(
        "Resize Owner column, 200 pixels wide, use arrow keys"
      );

      expect(fireEvent.keyDown(handle, { key: "ArrowRight" })).toBe(false);
      expect(onResize).toHaveBeenLastCalledWith("owner", 216);
      expect(document.activeElement).toBe(handle);
      expect(emulator.arrowsSeen).toBe(3);
      expect(scroller.scrollLeft).toBe(0);
    } finally {
      emulator.stop();
    }
  });

  it("still moves an unhandled header arrow to the adjacent header", () => {
    const onResize = vi.fn();
    render(<ResizableGrid navigableHeaderCells onResize={onResize} />);
    const ownerHeader = screen.getByRole("columnheader", { name: "Owner" });
    const nameHeader = screen.getByRole("columnheader", { name: "Name" });
    ownerHeader.focus();

    fireEvent.keyDown(ownerHeader, { key: "ArrowLeft" });

    expect(document.activeElement).toBe(nameHeader);
    expect(onResize).not.toHaveBeenCalled();
  });
});

describe("ISS-8068 AC2 — the resize arrow does not ALSO scroll the table", () => {
  it("marks the event handled, so the emulated default scroll never runs", () => {
    const onResize = vi.fn();
    render(<ResizableGrid onResize={onResize} />);
    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    const emulator = emulateBrowserArrowScroll(scroller);

    try {
      const notPrevented = fireEvent.keyDown(resizeHandle(), {
        key: "ArrowRight",
      });

      expect(emulator.arrowsSeen).toBe(1);
      expect(scroller.scrollLeft).toBe(0);
      expect(notPrevented).toBe(false);
      expect(onResize).toHaveBeenCalledWith("owner", 216);
    } finally {
      emulator.stop();
    }
  });

  it("prevents the default on ArrowLeft too", () => {
    render(<ResizableGrid />);
    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    const emulator = emulateBrowserArrowScroll(scroller);

    try {
      const notPrevented = fireEvent.keyDown(resizeHandle(), {
        key: "ArrowLeft",
      });

      expect(emulator.arrowsSeen).toBe(1);
      expect(scroller.scrollLeft).toBe(0);
      expect(notPrevented).toBe(false);
    } finally {
      emulator.stop();
    }
  });

  it("scrolls that same container for an arrow nothing prevented", () => {
    render(<ResizableGrid />);
    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    const emulator = emulateBrowserArrowScroll(scroller);

    try {
      const notPrevented = fireEvent.keyDown(scroller, { key: "ArrowRight" });

      expect(notPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(EMULATED_ARROW_SCROLL_PX);
    } finally {
      emulator.stop();
    }
  });
});

describe("ISS-8068 AC3 — the handle is focusable and names its current width", () => {
  it("states the column, the current width, and the operating keys", () => {
    render(<ResizableGrid />);

    expect(
      screen.getByRole("button", {
        name: "Resize Owner column, 200 pixels wide, use arrow keys",
      })
    ).toBeInTheDocument();
  });

  it("restates the NEW width after a keyboard resize", () => {
    render(<ResizableGrid />);

    fireEvent.keyDown(resizeHandle(), { key: "ArrowRight" });

    expect(
      screen.getByRole("button", {
        name: "Resize Owner column, 216 pixels wide, use arrow keys",
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Resize Owner column, 200 pixels wide, use arrow keys",
      })
    ).toBeNull();
  });

  it("is a real tab stop, not a pointer-only hit target", () => {
    render(<ResizableGrid />);
    const handle = resizeHandle();

    expect(handle.tagName).toBe("BUTTON");
    expect(handle.tabIndex).toBe(0);

    handle.focus();
    expect(document.activeElement).toBe(handle);
  });
});

describe("ISS-8068 — a non-finite width names no width at all", () => {
  it.each([
    ["NaN", Number.NaN],
    ["positive infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
  ])("states no width rather than a false one for %s", (_label, widthPx) => {
    render(<ResizableGrid initialWidthPx={widthPx} />);

    const name = resizeHandle().getAttribute("aria-label");

    expect(name).toBe("Resize Owner column, use arrow keys");
    expect(name).not.toMatch(STATES_A_WIDTH);
  });

  it("still names the width for a finite one, so the fallback is not blanket", () => {
    render(<ResizableGrid initialWidthPx={200} />);

    expect(resizeHandle().getAttribute("aria-label")).toBe(
      "Resize Owner column, 200 pixels wide, use arrow keys"
    );
  });
});

describe("ISS-8068 — a resize handle's name does not fold into its header's", () => {
  it("names the data column header by its label alone", () => {
    render(<ResizableGrid />);

    expect(screen.getByRole("columnheader", { name: "Owner" })).toHaveAttribute(
      "aria-label",
      "Owner"
    );
    expect(resizeHandle().getAttribute("aria-label")).toBe(
      "Resize Owner column, 200 pixels wide, use arrow keys"
    );
  });

  it("names the leading identity column header by its label alone", () => {
    render(<ResizableGrid leadResizable />);

    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute(
      "aria-label",
      "Name"
    );
    expect(
      screen.getByRole("button", { name: LEAD_RESIZE_HANDLE })
    ).toHaveAttribute(
      "aria-label",
      "Resize Name column, 240 pixels wide, use arrow keys"
    );
  });
});
