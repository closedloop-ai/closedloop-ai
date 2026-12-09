import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GridTableV2 } from "../components/ui/grid-table-v2";
import { GRID_ROW_DRAG_TYPE } from "../lib/grid-table-v2-group-drop";

const rows = [
  { id: "a", name: "Alpha" },
  { id: "b", name: "Beta" },
];
function transfer() {
  const data = new Map<string, string>();
  return {
    setData: (key: string, value: string) => data.set(key, value),
    getData: (key: string) => data.get(key) ?? "",
    effectAllowed: "",
    dropEffect: "",
  };
}
function mount(canDrop = true) {
  const onRowDrop = vi.fn();
  const onGroupDrop = vi.fn();
  const result = render(
    <GridTableV2
      canDropOnRow={() => canDrop}
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="1fr"
      groups={[{ key: "group", label: "Group", items: rows }]}
      items={rows}
      leadingLabel="Name"
      mode="expanded"
      onGroupDrop={onGroupDrop}
      onRowDrop={onRowDrop}
      renderCell={() => null}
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
  const first = screen
    .getByText("Alpha")
    .closest<HTMLElement>("[data-grid-row]");
  const second = screen
    .getByText("Beta")
    .closest<HTMLElement>("[data-grid-row]");
  if (!(first && second)) {
    throw new Error("Missing grid fixture row");
  }
  vi.spyOn(second, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 40,
    top: 40,
    bottom: 80,
    left: 0,
    right: 500,
    width: 500,
    height: 40,
    toJSON: () => ({}),
  });
  return { ...result, first, second, onRowDrop, onGroupDrop };
}
function dragOverAt(target: Element, clientY: number, dataTransfer: unknown) {
  const over = createEvent.dragOver(target, { dataTransfer });
  Object.defineProperties(over, {
    clientX: { value: 0 },
    clientY: { value: clientY },
  });
  fireEvent(target, over);
}
describe("preview follows the pointer (ISS-13056)", () => {
  it("moves with the pointer over a group header and drops the stale line", () => {
    const { container, second } = mount();
    const dataTransfer = transfer();
    const source = screen.getByRole("button", { name: "Drag Alpha" });
    const start = createEvent.dragStart(source, { dataTransfer });
    Object.defineProperties(start, {
      clientX: { value: 0 },
      clientY: { value: 20 },
    });
    fireEvent(source, start);
    dragOverAt(second, 42, dataTransfer);
    expect(second).toHaveAttribute("data-row-drop", "before");
    expect(screen.getByTestId("drag-preview-chip")).toHaveStyle({
      top: "42px",
    });

    const header = container.querySelector("[data-grid-group-header]");
    if (!header) {
      throw new Error("Missing group header");
    }
    dragOverAt(header, 5, dataTransfer);
    expect(screen.getByTestId("drag-preview-chip")).toHaveStyle({
      top: "5px",
    });
    expect(second).not.toHaveAttribute("data-row-drop");
  });
});
describe("free-moving preview and one visible target (ISS-13056)", () => {
  function startDrag(container: HTMLElement) {
    const dataTransfer = transfer();
    const source = screen.getByRole("button", { name: "Drag Alpha" });
    const start = createEvent.dragStart(source, { dataTransfer });
    Object.defineProperties(start, {
      clientX: { value: 30 },
      clientY: { value: 20 },
    });
    fireEvent(source, start);
    const header = container.querySelector("[data-grid-group-toggle]");
    if (!header) {
      throw new Error("Missing group header");
    }
    return { dataTransfer, header };
  }
  function dragOverAtPoint(
    target: Element,
    dataTransfer: unknown,
    clientX: number,
    clientY: number
  ) {
    const over = createEvent.dragOver(target, { dataTransfer });
    Object.defineProperties(over, {
      clientX: { value: clientX },
      clientY: { value: clientY },
    });
    fireEvent(target, over);
  }
  const visibleTargets = (container: HTMLElement) =>
    container.querySelectorAll("[data-row-drop], [data-group-drop]");

  it("moves the chip with the pointer on both axes, keeping its grab offset", () => {
    const { container } = mount();
    const { dataTransfer, header } = startDrag(container);
    const chip = screen.getByTestId("drag-preview-chip");
    const startLeft = Number.parseFloat(chip.style.left);

    dragOverAtPoint(header, dataTransfer, 230, 5);

    expect(Number.parseFloat(chip.style.left) - startLeft).toBe(200);
    expect(chip).toHaveStyle({ top: "5px" });
  });

  it("keeps the grab point exactly on the pointer at the start, mid-drag and over the inside zone", () => {
    const { container, second } = mount();
    const { dataTransfer, header } = startDrag(container);
    const chip = screen.getByTestId("drag-preview-chip");
    const atPointer = (x: number, y: number) =>
      expect(chip).toHaveStyle({ left: `${x}px`, top: `${y}px` });
    atPointer(30, 20);

    dragOverAtPoint(header, dataTransfer, 130, 5);
    atPointer(130, 5);

    dragOverAtPoint(second, dataTransfer, 90, 60);
    expect(second).toHaveAttribute("data-row-drop", "inside");
    atPointer(90, 60);
  });

  it("highlights the row as the one target over its inside zone", () => {
    const { container, second } = mount();
    const { dataTransfer } = startDrag(container);

    dragOverAtPoint(second, dataTransfer, 90, 60);

    expect(second).toHaveAttribute("data-row-drop", "inside");
    expect(second).toHaveClass(
      "data-[row-drop=inside]:bg-accent/40",
      "data-[row-drop=inside]:ring-2",
      "data-[row-drop=inside]:ring-ring",
      "data-[row-drop=inside]:ring-inset"
    );
    expect(container.querySelector("[data-group-drop]")).toBeNull();
    expect(visibleTargets(container)).toHaveLength(1);
  });

  it("shows the group header as the one target over a header, and the row line over a row", () => {
    const { container, second } = mount();
    const { dataTransfer, header } = startDrag(container);

    dragOverAtPoint(header, dataTransfer, 30, 5);
    expect(header).toHaveAttribute("data-group-drop", "target");
    expect(visibleTargets(container)).toHaveLength(1);

    dragOverAtPoint(second, dataTransfer, 30, 42);
    expect(header).not.toHaveAttribute("data-group-drop");
    expect(second).toHaveAttribute("data-row-drop", "before");
    expect(visibleTargets(container)).toHaveLength(1);

    dragOverAtPoint(header, dataTransfer, 30, 5);
    expect(second).not.toHaveAttribute("data-row-drop");
    expect(visibleTargets(container)).toHaveLength(1);
  });
});
describe("explicit row placement", () => {
  it.each([
    ["before", 0, 42, 42],
    ["after", 0, 78, 78],
    ["inside", 40, 60, 60],
  ] as const)(
    "keeps the chip at the pointer for the %s target",
    (placement, clientX, clientY, expectedTop) => {
      const { second } = mount();
      const dataTransfer = transfer();
      const source = screen.getByRole("button", { name: "Drag Alpha" });
      const start = createEvent.dragStart(source, { dataTransfer });
      Object.defineProperties(start, {
        clientX: { value: 0 },
        clientY: { value: 20 },
      });
      fireEvent(source, start);
      const over = createEvent.dragOver(second, { dataTransfer });
      Object.defineProperties(over, {
        clientX: { value: clientX },
        clientY: { value: clientY },
      });
      fireEvent(second, over);
      expect(second).toHaveAttribute("data-row-drop", placement);
      expect(screen.getByTestId("drag-preview-chip")).toHaveStyle({
        top: `${expectedTop}px`,
      });
    }
  );

  it("keeps whitespace available for selection and allows the explicit button grip to move before a row", () => {
    const { first, second, onRowDrop } = mount();
    const dataTransfer = transfer();
    expect(first).toHaveAttribute("draggable", "false");
    fireEvent.dragStart(screen.getByRole("button", { name: "Drag Alpha" }), {
      dataTransfer,
      clientX: 0,
    });
    expect(dataTransfer.getData(GRID_ROW_DRAG_TYPE)).toBe("a");
    const over = createEvent.dragOver(second, { dataTransfer });
    Object.defineProperties(over, {
      clientX: { value: 0 },
      clientY: { value: 42 },
    });
    fireEvent(second, over);
    expect(second).toHaveAttribute("data-row-drop", "before");
    fireEvent.drop(second, { dataTransfer });
    expect(onRowDrop).toHaveBeenCalledWith(rows[0], rows[1], "before");
  });
  it("actively refuses an illegal row placement without allowing its containing group to claim the drop", () => {
    const { second, onRowDrop, onGroupDrop } = mount(false);
    const dataTransfer = transfer();
    fireEvent.dragStart(screen.getByRole("button", { name: "Drag Alpha" }), {
      dataTransfer,
    });
    fireEvent.dragOver(second, { dataTransfer, clientY: 42 });
    fireEvent.drop(second, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("none");
    expect(onRowDrop).not.toHaveBeenCalled();
    expect(onGroupDrop).not.toHaveBeenCalled();
  });
});
