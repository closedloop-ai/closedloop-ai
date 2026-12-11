import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { TableInlineCreateRow } from "@closedloop-ai/design-system/components/ui/table-inline-create-row";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; status: string };

const ROWS: Row[] = [{ id: "1", name: "Alpha", status: "Active" }];
const TEMPLATE = "minmax(280px, 1fr) 130px 130px 304px 220px";

function renderColumnLayout() {
  return render(
    <GridTableV2<Row>
      cardRender={(row) => <div>{row.name}</div>}
      columns={[{ id: "status", label: "Status" }]}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      renderAfterRows={
        <TableInlineCreateRow
          active={false}
          gridTemplateColumns={TEMPLATE}
          label="Add issue"
          onActivate={vi.fn()}
          onCancel={vi.fn()}
          onCommit={vi.fn()}
        />
      }
      renderCell={(_columnId, row) => row.status}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

function inlineRow(): HTMLElement {
  const row = document.querySelector<HTMLElement>("[data-inline-create-row]");
  if (!row) {
    throw new Error("Missing the inline add row");
  }
  return row;
}

describe("inline add row in a GridTableV2 that has a card renderer", () => {
  it("does not take the one-column track and keeps min-w-fit in the column layout", () => {
    renderColumnLayout();
    expect(inlineRow().style.gridTemplateColumns).not.toBe("minmax(0, 1fr)");
    expect(inlineRow()).toHaveClass("min-w-fit");
  });
});
