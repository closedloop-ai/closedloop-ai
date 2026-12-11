import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import type { GridTableV2Props } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [{ id: "row-0", name: "Alpha" }];

const COLUMNS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];

afterEach(cleanup);

function renderGrid(trailingHeader: GridTableV2Props<Row>["trailingHeader"]) {
  render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns="200px 120px 120px 40px"
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      renderCell={(columnId, row) => <span>{`${columnId} ${row.name}`}</span>}
      renderLead={(row) => <span>{row.name}</span>}
      trailingHeader={trailingHeader}
    />
  );
  const grid = screen.getByRole("grid");
  const headers = within(within(grid).getAllByRole("row")[0]).getAllByRole(
    "columnheader"
  );
  return { grid, headers };
}

function columnContract(grid: HTMLElement, headers: HTMLElement[]) {
  return {
    colCount: grid.getAttribute("aria-colcount"),
    headerIndexes: headers.map((header) =>
      header.getAttribute("aria-colindex")
    ),
  };
}

const EXPECTED_CONTRACT = {
  colCount: "4",
  headerIndexes: ["1", "2", "3", "4"],
};

describe("GridTableV2 trailing header (ISS-13394)", () => {
  it("wraps a node trailing header in a columnheader at the trailing track", () => {
    const { grid, headers } = renderGrid(
      <button type="button">Add field</button>
    );
    expect(columnContract(grid, headers)).toEqual(EXPECTED_CONTRACT);
    expect(
      within(headers[3] as HTMLElement).getByRole("button", {
        name: "Add field",
      })
    ).toBeTruthy();
  });

  it("hands a render function the trailing track's column index", () => {
    const { grid, headers } = renderGrid((_cellProps, columnIndex) => (
      // biome-ignore lint/a11y/useSemanticElements: an ARIA grid's trailing header cannot be a native th outside table markup.
      <div aria-colindex={columnIndex} role="columnheader" tabIndex={-1}>
        <button type="button">Add field</button>
      </div>
    ));
    expect(columnContract(grid, headers)).toEqual(EXPECTED_CONTRACT);
  });
});
