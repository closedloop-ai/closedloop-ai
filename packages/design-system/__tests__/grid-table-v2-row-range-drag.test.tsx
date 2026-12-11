import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  EMPTY_GRID_ROW_SELECTION,
  type GridRowSelection,
  resolveGridRowSelection,
} from "@closedloop-ai/design-system/lib/grid-table-v2-selection";
import { GridRowPrimaryGesture } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "row-0", name: "Alpha" },
  { id: "row-1", name: "Bravo" },
  { id: "row-2", name: "Charlie" },
  { id: "row-3", name: "Delta" },
];

const ROW_HEIGHT = 40;

let selections: string[][] = [];

function Host({
  enableRowRangeDrag,
  primaryRowGesture,
  withGroupDrop = false,
}: {
  enableRowRangeDrag: boolean;
  primaryRowGesture?: GridRowPrimaryGesture;
  withGroupDrop?: boolean;
}) {
  const [selection, setSelection] = useState<GridRowSelection>(
    EMPTY_GRID_ROW_SELECTION
  );
  const activate = (
    row: Row,
    modifiers: {
      ctrlKey: boolean;
      metaKey: boolean;
      shiftKey: boolean;
    }
  ) => {
    setSelection((current) => {
      const next = resolveGridRowSelection(
        current,
        row.id,
        modifiers,
        ROWS.map((candidate) => candidate.id)
      );
      selections.push([...next.selectedIds]);
      return next;
    });
  };
  return (
    <GridTableV2<Row>
      columns={[{ id: "status", label: "Status" }]}
      enableRowRangeDrag={enableRowRangeDrag}
      getRowId={(row) => row.id}
      gridTemplateColumns="200px 120px"
      isRowSelected={(row) => selection.selectedIds.has(row.id)}
      items={ROWS}
      leadingLabel="Name"
      onGroupDrop={withGroupDrop ? groupDrop : undefined}
      onRowClick={activate}
      onRowKeyboardNavigate={activate}
      onRowRangeDrag={activate}
      primaryRowGesture={primaryRowGesture}
      renderCell={(_columnId, row) => (
        <button type="button">
          {`Open ${row.name}`}
          <svg aria-hidden data-testid={`button-glyph-${row.name}`} />
        </button>
      )}
      renderLead={(row) => (
        <span>
          {row.name}
          <svg aria-hidden data-testid={`glyph-${row.name}`} />
        </span>
      )}
    />
  );
}

function rowElement(name: string): HTMLElement {
  const row = screen.getByText(name).closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`no grid row around ${name}`);
  }
  return row;
}

function centreOf(index: number): number {
  return index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

function stubRowBoxes() {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-selectable-row]")
  );
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () =>
      ({
        bottom: (index + 1) * ROW_HEIGHT,
        height: ROW_HEIGHT,
        left: 0,
        right: 300,
        top: index * ROW_HEIGHT,
        width: 300,
        x: 0,
        y: index * ROW_HEIGHT,
        toJSON: () => ({}),
      }) as DOMRect;
  });
  return rows;
}

function gridBody(): HTMLElement {
  const body = document.querySelector<HTMLElement>("[data-grid-body]");
  if (!body) {
    throw new Error("no grid body");
  }
  return body;
}

function stubPointerCapture(body: HTMLElement) {
  const held = new Set<number>();
  const everCaptured: number[] = [];
  body.setPointerCapture = (pointerId: number) => {
    held.add(pointerId);
    everCaptured.push(pointerId);
  };
  body.releasePointerCapture = (pointerId: number) => {
    held.delete(pointerId);
  };
  body.hasPointerCapture = (pointerId: number) => held.has(pointerId);
  return { everCaptured, held };
}

function trackLiveListeners(body: EventTarget, type: string) {
  const live = new Set<EventListenerOrEventListenerObject>();
  const add: EventTarget["addEventListener"] = body.addEventListener.bind(body);
  const remove: EventTarget["removeEventListener"] =
    body.removeEventListener.bind(body);
  body.addEventListener = (
    name: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions
  ) => {
    if (name === type && listener) {
      live.add(listener);
    }
    add(name, listener, options);
  };
  body.removeEventListener = (
    name: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions
  ) => {
    if (name === type && listener) {
      live.delete(listener);
    }
    remove(name, listener, options);
  };
  return { count: () => live.size };
}

function pressRow(row: HTMLElement, init: Record<string, unknown> = {}) {
  fireEvent.pointerDown(row, {
    button: 0,
    pointerId: 1,
    pointerType: "mouse",
    ...init,
  });
}

function movePointerTo(body: HTMLElement, index: number) {
  fireEvent.pointerMove(body, { clientY: centreOf(index), pointerId: 1 });
}

function startNativeDragIfAllowed(
  row: HTMLElement,
  body: HTMLElement
): boolean {
  if (!row.draggable) {
    return false;
  }
  fireEvent.dragStart(row, {
    dataTransfer: { effectAllowed: "", setData: () => undefined },
  });
  fireEvent.pointerCancel(body, { pointerId: 1 });
  return true;
}

function latestSelection(): string[] {
  return selections.at(-1) ?? [];
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("GridTableV2 pointer row range drag (ISS-8747)", () => {
  beforeEach(() => {
    selections = [];
  });

  it("selects the contiguous range the pointer crossed", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    expect(selections).toEqual([]);

    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("re-resolves from the press row when the drag comes back", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Bravo"));
    movePointerTo(body, 3);
    expect(latestSelection()).toEqual(["row-1", "row-2", "row-3"]);

    movePointerTo(body, 0);
    expect(latestSelection()).toEqual(["row-0", "row-1"]);
    fireEvent.pointerUp(body, { pointerId: 1 });
  });

  it("keeps the anchor after release, so a later Shift-click extends from the press row", async () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Bravo"));
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });
    expect(latestSelection()).toEqual(["row-1", "row-2"]);

    await nextTask();
    fireEvent.click(rowElement("Delta"), { shiftKey: true });
    expect(latestSelection()).toEqual(["row-1", "row-2", "row-3"]);
  });

  it("does not let the release's own click collapse the range", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });
    fireEvent.click(rowElement("Alpha"));

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("leaves a plain click alone, so only the click path reports it", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    stubPointerCapture(gridBody());

    pressRow(rowElement("Charlie"));
    fireEvent.pointerUp(gridBody(), { pointerId: 1 });
    fireEvent.click(rowElement("Charlie"));

    expect(selections).toEqual([["row-2"]]);
  });

  it("never starts a drag from a control that owns its own click", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    const control = screen.getByRole("button", { name: "Open Alpha" });
    fireEvent.pointerDown(control, { button: 0, pointerId: 1 });
    movePointerTo(body, 3);

    expect(selections).toEqual([]);
  });

  it("stops cleanly at the last rendered row when the pointer leaves the grid", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Bravo"));
    fireEvent.pointerMove(body, { clientY: 5000, pointerId: 1 });
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(latestSelection()).toEqual(["row-1", "row-2", "row-3"]);
  });

  it("captures only once the press becomes a drag, and releases on commit", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    const capture = stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    expect(capture.everCaptured).toEqual([]);

    movePointerTo(body, 1);
    expect(capture.held.has(1)).toBe(true);

    fireEvent.pointerUp(body, { pointerId: 1 });
    expect(capture.held.has(1)).toBe(false);
    expect(latestSelection()).toEqual(["row-0", "row-1"]);
  });

  it("leaves a press that never moved uncaptured, so its click still reaches the row", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    const capture = stubPointerCapture(body);

    pressRow(rowElement("Charlie"));
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(capture.everCaptured).toEqual([]);
    fireEvent.click(rowElement("Charlie"));
    expect(selections).toEqual([["row-2"]]);
  });

  it("retires a live drag when a second pointer presses, instead of leaking its listeners", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);
    const live = trackLiveListeners(body.ownerDocument, "pointermove");

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 1);
    expect(live.count()).toBe(1);

    fireEvent.pointerDown(rowElement("Charlie"), { button: 0, pointerId: 2 });

    expect(live.count()).toBe(1);

    fireEvent.pointerUp(body, { pointerId: 2 });
    expect(live.count()).toBe(0);
  });

  it("starts a range from a press on a decorative SVG inside the row", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    const glyph = screen.getByTestId("glyph-Alpha");
    fireEvent.pointerDown(glyph, { button: 0, pointerId: 1 });
    movePointerTo(body, 2);

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("still refuses a press on an SVG inside an interactive control", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    fireEvent.pointerDown(screen.getByTestId("button-glyph-Alpha"), {
      button: 0,
      pointerId: 1,
    });
    movePointerTo(body, 2);

    expect(selections).toEqual([]);
  });

  it("retires a drag whose first move lands outside the grid", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);
    const live = trackLiveListeners(body.ownerDocument, "pointermove");

    pressRow(rowElement("Bravo"));
    expect(live.count()).toBe(1);

    fireEvent.pointerMove(document.body, {
      clientY: centreOf(ROWS.length) + ROW_HEIGHT,
      pointerId: 1,
    });
    expect(latestSelection()).toEqual(["row-1", "row-2", "row-3"]);

    fireEvent.pointerUp(document.body, { pointerId: 1 });
    expect(live.count()).toBe(0);
  });

  it("ignores a release from a pointer that is not driving the drag", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 1);
    fireEvent.pointerUp(body, { pointerId: 9 });

    fireEvent.pointerMove(body, { clientY: centreOf(2), pointerId: 1 });
    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("suppresses text selection from the press, before the pointer has crossed a row", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    expect(body).not.toHaveClass("select-none");
    pressRow(rowElement("Alpha"));
    expect(body).toHaveClass("select-none");

    movePointerTo(body, 1);
    expect(body).toHaveClass("select-none");

    fireEvent.pointerUp(body, { pointerId: 1 });
    expect(body).not.toHaveClass("select-none");
  });

  it("gives the class back when a press is released without ever moving", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(body).not.toHaveClass("select-none");
  });

  it("cancels the press default, so the browser never opens a selection", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    stubPointerCapture(gridBody());

    const notPrevented = fireEvent.pointerDown(rowElement("Alpha"), {
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
    });

    expect(notPrevented).toBe(false);
  });

  it("clears a selection the press landed inside", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);
    const removeAllRanges = vi.fn();
    vi.spyOn(body.ownerDocument, "getSelection").mockReturnValue({
      removeAllRanges,
    } as unknown as Selection);

    pressRow(rowElement("Alpha"));

    expect(removeAllRanges).toHaveBeenCalledTimes(1);
  });

  it("focuses the cell the press landed in, which the cancelled default no longer does", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    stubPointerCapture(gridBody());
    const pressTarget = screen.getByText("Alpha");
    const pressCell = pressTarget.closest<HTMLElement>("[data-grid-cell]");
    expect(document.activeElement).not.toBe(pressCell);

    pressRow(pressTarget);

    expect(document.activeElement).toBe(pressCell);
  });

  it("leaves a press that cannot begin a range completely alone", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);
    const removeAllRanges = vi.fn();
    vi.spyOn(body.ownerDocument, "getSelection").mockReturnValue({
      removeAllRanges,
    } as unknown as Selection);

    const notPrevented = fireEvent.pointerDown(rowElement("Alpha"), {
      button: 0,
      pointerId: 1,
      pointerType: "touch",
    });

    expect(notPrevented).toBe(true);
    expect(removeAllRanges).not.toHaveBeenCalled();
    expect(body).not.toHaveClass("select-none");
  });

  it("does nothing at all while the flag is closed", () => {
    render(<Host enableRowRangeDrag={false} />);
    expect(
      document.querySelectorAll("[data-grid-selectable-row]")
    ).toHaveLength(0);
    const body = gridBody();
    const setCapture = vi.fn();
    body.setPointerCapture = setCapture;

    pressRow(rowElement("Alpha"));
    fireEvent.pointerMove(body, { clientY: centreOf(2), pointerId: 1 });
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(setCapture).not.toHaveBeenCalled();
    expect(selections).toEqual([]);
  });

  it("stays closed for a caller that passes no flag at all", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "status", label: "Status" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS}
        leadingLabel="Name"
        onRowRangeDrag={() => {
          selections.push(["reported"]);
        }}
        renderCell={() => null}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    expect(
      document.querySelectorAll("[data-grid-selectable-row]")
    ).toHaveLength(0);
    pressRow(rowElement("Alpha"));
    fireEvent.pointerMove(gridBody(), { clientY: centreOf(2), pointerId: 1 });
    expect(selections).toEqual([]);
  });

  it.each([undefined, GridRowPrimaryGesture.Drop])(
    "leaves Shift+ArrowDown selection intact with primary gesture %s",
    (primaryRowGesture) => {
      render(<Host enableRowRangeDrag primaryRowGesture={primaryRowGesture} />);
      stubRowBoxes();
      stubPointerCapture(gridBody());

      fireEvent.click(rowElement("Alpha"));
      expect(latestSelection()).toEqual(["row-0"]);

      const cell = screen
        .getByText("Alpha")
        .closest<HTMLElement>("[data-grid-cell]") as HTMLElement;
      cell.focus();
      fireEvent.keyDown(cell, { key: "ArrowDown", shiftKey: true });

      expect(latestSelection()).toEqual(["row-0", "row-1"]);
    }
  );
});

describe("GridTableV2 pointer row range drag touch parity (ISS-8747)", () => {
  beforeEach(() => {
    selections = [];
  });

  it("never starts a range from a touch press, so the list still scrolls", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"), { pointerType: "touch" });
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(selections).toEqual([]);
  });

  it("still starts one from a mouse press over the same rows", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("leaves a touch press on a native drag row exactly as it renders today", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    expect(rowElement("Alpha").draggable).toBe(true);
    pressRow(rowElement("Alpha"), { pointerType: "touch" });
    movePointerTo(body, 2);

    expect(selections).toEqual([]);
    expect(rowElement("Alpha").draggable).toBe(true);
  });
});

describe("GridTableV2 range drag against native group drag (ISS-8747)", () => {
  beforeEach(() => {
    selections = [];
    groupDrop.mockClear();
    releaseAlt();
  });

  it.each([undefined, GridRowPrimaryGesture.Drop])(
    "gives an unmodified press to native drag with primary gesture %s",
    (primaryRowGesture) => {
      render(
        <Host
          enableRowRangeDrag
          primaryRowGesture={primaryRowGesture}
          withGroupDrop
        />
      );
      stubRowBoxes();
      const body = gridBody();
      stubPointerCapture(body);

      const row = rowElement("Alpha");
      pressRow(row);
      expect(startNativeDragIfAllowed(row, body)).toBe(true);
      movePointerTo(body, 2);

      expect(selections).toEqual([]);
    }
  );

  it.each([undefined, GridRowPrimaryGesture.Drop])(
    "ISS-13479 AC-004 gives Alt range drag with primary gesture %s",
    (primaryRowGesture) => {
      render(
        <Host
          enableRowRangeDrag
          primaryRowGesture={primaryRowGesture}
          withGroupDrop
        />
      );
      stubRowBoxes();
      const body = gridBody();
      stubPointerCapture(body);

      holdAlt();
      const row = rowElement("Alpha");
      pressRow(row, { altKey: true });
      startNativeDragIfAllowed(row, body);
      movePointerTo(body, 2);
      fireEvent.pointerUp(body, { pointerId: 1 });

      expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
    }
  );

  it("restores the native drag the moment Alt is released", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    holdAlt();
    releaseAlt();
    const row = rowElement("Alpha");
    pressRow(row);
    startNativeDragIfAllowed(row, body);
    movePointerTo(body, 2);

    expect(selections).toEqual([]);
    expect(row.draggable).toBe(true);
  });

  it("takes the native drag away when Alt arrives AFTER the press", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    const row = rowElement("Alpha");
    pressRow(row, { altKey: true });
    holdAlt();
    startNativeDragIfAllowed(row, body);
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
  });

  it("gives it back when Alt is released mid-gesture", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    holdAlt();
    const row = rowElement("Alpha");
    pressRow(row, { altKey: true });
    releaseAlt();
    startNativeDragIfAllowed(row, body);
    movePointerTo(body, 2);

    expect(selections).toEqual([]);
  });

  it("does not leave the modifier stuck on when the window loses focus", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    holdAlt();
    fireEvent.blur(globalThis.window);

    const row = rowElement("Alpha");
    pressRow(row);
    startNativeDragIfAllowed(row, body);
    movePointerTo(body, 2);

    expect(selections).toEqual([]);
    expect(row.draggable).toBe(true);
  });

  it("renders the row undraggable while Alt is held", () => {
    render(<Host enableRowRangeDrag withGroupDrop />);
    stubRowBoxes();

    expect(rowElement("Alpha").draggable).toBe(true);
    holdAlt();
    expect(rowElement("Alpha").draggable).toBe(false);
    releaseAlt();
    expect(rowElement("Alpha").draggable).toBe(true);
  });

  it("does nothing to a row that is not a native drag source", () => {
    render(<Host enableRowRangeDrag />);
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    holdAlt();

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 1);

    expect(latestSelection()).toEqual(["row-0", "row-1"]);
  });

  it("leaves the native drag alone while the range gate is closed", () => {
    render(<Host enableRowRangeDrag={false} withGroupDrop />);
    stubRowBoxes();

    holdAlt();

    expect(rowElement("Alpha").draggable).toBe(true);
  });

  it("ISS-13479 gives plain drag to range selection when a drop callback is also present", () => {
    render(
      <Host
        enableRowRangeDrag
        primaryRowGesture={GridRowPrimaryGesture.Range}
        withGroupDrop
      />
    );
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    const row = rowElement("Alpha");
    pressRow(row);
    expect(startNativeDragIfAllowed(row, body)).toBe(false);
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(latestSelection()).toEqual(["row-0", "row-1", "row-2"]);
    expect(groupDrop).not.toHaveBeenCalled();
  });

  it("ISS-13479 leaves a drop-primary row without a target inert instead of selecting", () => {
    render(
      <Host enableRowRangeDrag primaryRowGesture={GridRowPrimaryGesture.Drop} />
    );
    stubRowBoxes();
    const body = gridBody();
    stubPointerCapture(body);

    pressRow(rowElement("Alpha"));
    movePointerTo(body, 2);
    fireEvent.pointerUp(body, { pointerId: 1 });

    expect(selections).toEqual([]);
  });
});

const groupDrop = vi.fn();

function holdAlt() {
  fireEvent.keyDown(globalThis.window, { altKey: true, key: "Alt" });
}

function releaseAlt() {
  fireEvent.keyUp(globalThis.window, { altKey: false, key: "Alt" });
}
