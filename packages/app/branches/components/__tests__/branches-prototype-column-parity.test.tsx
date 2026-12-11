import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { BranchRow } from "../../lib/branch-row";
import { BRANCH_SAMPLE_ROWS } from "../../lib/branch-sample-data";
import { APPROVED_BRANCH_COLUMN_SPECS } from "../approved-branches-grid-adapter";
import { BranchesTable } from "../branches-table";

const APPROVED_COLUMNS = APPROVED_BRANCH_COLUMN_SPECS;
const APPROVED_COLUMN_IDS: string[] = APPROVED_COLUMNS.map(
  (column) => column.id
);

function sampleRow(): BranchRow {
  const base = BRANCH_SAMPLE_ROWS[0];
  if (!base) {
    throw new Error("BRANCH_SAMPLE_ROWS is empty");
  }
  return base;
}

function renderApprovedTable() {
  const row = sampleRow();
  return render(
    <AppCoreStoryProviders>
      <BranchesTable
        allRows={[row]}
        approved
        columnOrder={[]}
        columnWidths={{}}
        includePriorityColumn
        items={[row]}
        onColumnOrderChange={() => undefined}
        onColumnWidthChange={() => undefined}
        onSort={() => undefined}
        sortBy="lastActivity"
        sortDir="desc"
        visibleColumns={new Set(APPROVED_COLUMN_IDS)}
      />
    </AppCoreStoryProviders>
  );
}

describe("Branches approved column rendering (ISS-10265)", () => {
  it("renders those columns, in that order, on the shipped approved table", () => {
    renderApprovedTable();
    const rendered = screen
      .getAllByRole("columnheader")
      .map((header) => header.getAttribute("data-column-id"))
      .filter((id): id is string => id !== null);
    expect(rendered.filter((id) => APPROVED_COLUMN_IDS.includes(id))).toEqual(
      APPROVED_COLUMN_IDS
    );
  });

  it("paints the declared label for each of those headers", () => {
    renderApprovedTable();
    for (const column of APPROVED_COLUMNS) {
      expect(
        screen.getByRole("columnheader", { name: new RegExp(column.label) })
      ).toBeDefined();
    }
  });
});
