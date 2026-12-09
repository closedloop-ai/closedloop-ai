// @vitest-environment jsdom

import { ListRowDragHandle } from "@repo/app/shared/components/list-row-drag-handle";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "first", name: "First row" },
  { id: "second", name: "Second row" },
];

describe("row drag handle and the tab order", () => {
  it("keeps the product grid's own handle out of the tab order", () => {
    render(
      <ProductGridTableV2<Row>
        columns={[]}
        getRowId={(row) => row.id}
        gridTemplateColumns="minmax(12rem, 1fr)"
        items={ROWS}
        leadingLabel="Name"
        mode="expanded"
        renderCell={() => null}
        renderLead={(row) => row.name}
        rowDrag={{
          canDragRow: () => true,
          getRowLabel: (row) => row.name,
        }}
      />
    );

    const handles = ROWS.map((row) =>
      screen.getByRole("button", { name: manualReorderHandleLabel(row.name) })
    );
    expect(handles).toHaveLength(ROWS.length);
    for (const handle of handles) {
      expect(handle.tabIndex).toBe(-1);
      expect(handle).toHaveAttribute("draggable", "true");
    }
  });

  it("leaves a handle a page renders itself in the tab order", () => {
    render(<ListRowDragHandle rowLabel="First row" />);

    const handle = screen.getByRole("button", {
      name: manualReorderHandleLabel("First row"),
    });
    expect(handle).not.toHaveAttribute("tabindex");
    expect(handle.tabIndex).toBe(0);
  });

  it("keeps the product grid's own handle in the tab order where the list asks", () => {
    const [withDefault, withNone] = ROWS;
    if (!(withDefault && withNone)) {
      throw new Error("expected two rows");
    }
    renderGrid({
      handleTabStop: true,
      renderHandle: (row) => (row.id === withNone.id ? null : undefined),
    });

    const handle = screen.getByRole("button", {
      name: manualReorderHandleLabel(withDefault.name),
    });
    expect(handle.tabIndex).toBe(0);
    expect(
      screen.queryByRole("button", {
        name: manualReorderHandleLabel(withNone.name),
      })
    ).toBeNull();
  });
});

function renderGrid(rowDrag: {
  handleTabStop?: boolean;
  renderHandle?: (row: Row) => ReactNode;
}) {
  return render(
    <ProductGridTableV2<Row>
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(12rem, 1fr)"
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      renderCell={() => null}
      renderLead={(row) => row.name}
      rowDrag={{
        canDragRow: () => true,
        getRowLabel: (row) => row.name,
        ...rowDrag,
      }}
    />
  );
}
