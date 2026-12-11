// @vitest-environment jsdom

import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { createStoryDataTransfer } from "@repo/app/shared/storybook/story-drag";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "first", name: "First row" },
  { id: "second", name: "Second row" },
];

function dragFromHandle(row: Row): void {
  const handle = screen.getByRole("button", {
    name: manualReorderHandleLabel(row.name),
  });
  fireEvent.dragStart(handle, {
    dataTransfer: createStoryDataTransfer(),
  });
}

function Grid({ previewCount }: { previewCount?: (row: Row) => number }) {
  return (
    <ProductGridTableV2<Row>
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(12rem, 1fr)"
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      onGroupDrop={() => undefined}
      renderCell={() => null}
      renderLead={(row) => row.name}
      rowDrag={{
        canDragRow: () => true,
        getRowLabel: (row) => row.name,
        previewCount,
      }}
    />
  );
}

describe("the shared row drag's chip count", () => {
  it("shows the chip with the row's name and the number of rows the drag carries", () => {
    render(<Grid previewCount={(row) => (row.id === "first" ? 3 : 1)} />);

    dragFromHandle(ROWS[0] as Row);

    const chip = screen.getByTestId("drag-preview-chip");
    expect(chip).toHaveTextContent("First row");
    expect(chip.querySelector("[data-drag-preview-count]")).toHaveTextContent(
      "3"
    );
  });

  it("shows no count when the drag carries one row", () => {
    render(<Grid previewCount={() => 1} />);

    dragFromHandle(ROWS[1] as Row);

    const chip = screen.getByTestId("drag-preview-chip");
    expect(chip).toHaveTextContent("Second row");
    expect(chip.querySelector("[data-drag-preview-count]")).toBeNull();
  });

  it("shows no chip for a page that states no count", () => {
    render(<Grid />);

    dragFromHandle(ROWS[0] as Row);

    expect(screen.queryByTestId("drag-preview-chip")).toBeNull();
  });
});
