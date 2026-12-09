import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GridTableV2 } from "../components/ui/grid-table-v2";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "../lib/vocabulary/session-replay-block";

const rows = Array.from({ length: 8 }, (_, index) => ({
  id: `row-${index}`,
  name: `Row ${index}`,
}));

function transfer() {
  const data = new Map<string, string>();
  return {
    setData: (key: string, value: string) => data.set(key, value),
    getData: (key: string) => data.get(key) ?? "",
    effectAllowed: "",
    dropEffect: "",
  };
}

function dragEvent(
  type: "dragStart" | "dragOver",
  target: Element,
  dataTransfer: ReturnType<typeof transfer>,
  clientX: number,
  clientY: number
) {
  const event = createEvent[type](target, { dataTransfer });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
  });
  fireEvent(target, event);
}

function mount() {
  const renderCell = vi.fn(() => null);
  render(
    <GridTableV2
      columns={[{ id: "extra", label: "Extra" }]}
      getRowId={(row) => row.id}
      gridTemplateColumns="1fr 100px"
      items={rows}
      leadingLabel="Name"
      mode="expanded"
      onRowDrop={vi.fn()}
      renderCell={renderCell}
      renderLead={(row) => (
        <>
          <button
            aria-label={`Drag ${row.name}`}
            data-grid-row-drag-handle=""
            draggable
            type="button"
          >
            Grip
          </button>
          <span>{row.name}</span>
        </>
      )}
      rowDragHandleOnly
      rowDragPreviewLabel={(row) => row.name}
    />
  );
  return renderCell;
}

function rowElement(name: string): HTMLElement {
  const row = screen.getByText(name).closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`Missing row ${name}`);
  }
  return row;
}

describe("row drag rendering (ISS-13043)", () => {
  it("re-renders no cell for any pointer move, within a row or across rows", () => {
    const renderCell = mount();
    const dataTransfer = transfer();
    dragEvent(
      "dragStart",
      screen.getByRole("button", { name: "Drag Row 0" }),
      dataTransfer,
      0,
      20
    );
    const afterStart = renderCell.mock.calls.length;

    for (const [name, y] of [
      ["Row 3", 10],
      ["Row 3", 14],
      ["Row 3", 30],
      ["Row 4", 12],
      ["Row 5", 12],
    ] as const) {
      dragEvent("dragOver", rowElement(name), dataTransfer, 0, y);
    }

    expect(renderCell.mock.calls.length - afterStart).toBe(0);
  });

  it("still draws the drop line on the row under the pointer, and only there", () => {
    mount();
    const dataTransfer = transfer();
    dragEvent(
      "dragStart",
      screen.getByRole("button", { name: "Drag Row 0" }),
      dataTransfer,
      0,
      20
    );

    dragEvent("dragOver", rowElement("Row 3"), dataTransfer, 0, 10);
    const first = rowElement("Row 3").getAttribute("data-row-drop");
    dragEvent("dragOver", rowElement("Row 4"), dataTransfer, 0, 10);

    expect(first).not.toBeNull();
    expect(rowElement("Row 3")).not.toHaveAttribute("data-row-drop");
    expect(rowElement("Row 4")).toHaveAttribute("data-row-drop");
  });
});

describe("row drag chip in session replays (ISS-13467 DT-29)", () => {
  it("replay-blocks the dragged row's chip, apart from the grid body's own block", () => {
    mount();
    const gridBody = rowElement("Row 0").closest(SESSION_REPLAY_BLOCK_SELECTOR);
    dragEvent(
      "dragStart",
      screen.getByRole("button", { name: "Drag Row 0" }),
      transfer(),
      0,
      20
    );

    const chip = screen.getByTestId("drag-preview-chip");
    expect(chip).toHaveTextContent("Row 0");
    const blocked = chip.closest(SESSION_REPLAY_BLOCK_SELECTOR);
    expect(blocked).not.toBeNull();
    expect(blocked).not.toBe(gridBody);
  });
});
