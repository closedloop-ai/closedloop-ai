import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { createEvent, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const ROWS = [
  { id: "one", name: "Save" },
  { id: "two", name: "Cancel" },
];

describe("grid row activation boundary", () => {
  it("prevents modified row presses from selecting page text without claiming native controls", () => {
    const select = vi.fn();
    const view = render(
      <GridTableV2
        columns={[{ id: "action", label: "Action" }]}
        getRowId={(row: (typeof ROWS)[number]) => row.id}
        gridTemplateColumns="200px 100px"
        items={ROWS}
        leadingLabel="Name"
        onRowClick={select}
        renderCell={() => (
          <div>
            <button type="button">Edit</button>
            <a href="#target">Open target</a>
            <input aria-label="Value" />
            <span contentEditable suppressContentEditableWarning>
              Draft
            </span>
            <span data-no-row-select>Resize</span>
          </div>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const target = view.getByText("Save");
    for (const modifier of [
      { shiftKey: true },
      { metaKey: true },
      { ctrlKey: true },
    ]) {
      const down = createEvent.mouseDown(target, { button: 0, ...modifier });
      fireEvent(target, down);
      expect(down.defaultPrevented).toBe(true);
      expect(target.closest("[data-grid-cell]")).toHaveFocus();
      fireEvent.click(target, modifier);
    }
    expect(select).toHaveBeenCalledTimes(3);
    for (const control of [
      view.getAllByRole("button", { name: "Edit" })[0],
      view.getAllByRole("link", { name: "Open target" })[0],
      view.getAllByRole("textbox", { name: "Value" })[0],
      view.getAllByText("Draft")[0],
      view.getAllByText("Resize")[0],
    ]) {
      const down = createEvent.mouseDown(control, {
        button: 0,
        shiftKey: true,
      });
      fireEvent(control, down);
      expect(down.defaultPrevented).toBe(false);
    }
    for (const properties of [{ button: 0 }, { button: 2, shiftKey: true }]) {
      const down = createEvent.mouseDown(target, properties);
      fireEvent(target, down);
      expect(down.defaultPrevented).toBe(false);
    }
  });

  it("marks only actionable rows and preserves nested control ownership", () => {
    const select = vi.fn();
    const open = vi.fn();
    const props = {
      columns: [{ id: "action", label: "Action" }],
      getRowId: (row: (typeof ROWS)[number]) => row.id,
      gridTemplateColumns: "200px 100px",
      leadingLabel: "Name",
      items: ROWS,
      renderLead: (row: (typeof ROWS)[number]) => row.name,
      renderCell: () => (
        <button onClick={open} type="button">
          <svg aria-hidden="true" data-testid="nested-action-icon" />
          Open
        </button>
      ),
    };
    const view = render(<GridTableV2 {...props} onRowClick={select} />);
    const row = view.getByText("Save").closest("[data-grid-row]");
    expect(row).toHaveAttribute("data-analytics-action", "true");
    expect(row).toHaveAttribute("data-analytics-label", "Select row");
    expect(row).toHaveAttribute(
      "data-analytics-label-source",
      JSON.stringify(["Select row"])
    );
    fireEvent.click(view.getByText("Save"));
    expect(select).toHaveBeenCalledExactlyOnceWith(
      ROWS[0],
      expect.anything(),
      ROWS
    );
    fireEvent.click(view.getAllByRole("button", { name: "Open" })[0]);
    expect(open).toHaveBeenCalledOnce();
    expect(select).toHaveBeenCalledOnce();
    fireEvent.click(view.getAllByTestId("nested-action-icon")[0]);
    expect(open).toHaveBeenCalledTimes(2);
    expect(select).toHaveBeenCalledOnce();
    view.rerender(<GridTableV2 {...props} />);
    expect(
      view.getByText("Save").closest("[data-grid-row]")
    ).not.toHaveAttribute("data-analytics-action");
    expect(
      view.getByText("Save").closest("[data-grid-row]")
    ).not.toHaveAttribute("data-analytics-label-source");
  });
});
