import {
  GridTable,
  type GridTableColumn,
} from "@closedloop-ai/design-system/components/ui/grid-table";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { stubContainerWidthPx } from "./fixtures/container-width";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha" },
  { id: "2", name: "Beta" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
  { id: "repo", label: "Repo" },
  { id: "cost", label: "Cost" },
  { id: "updated", label: "Updated" },
];

const DECLARED_TEMPLATE = "minmax(300px, 1fr) 190px 190px 190px 190px 190px";

const CONTAINER_WIDTH_PX = 800;

const FITTED_TEMPLATE = "minmax(420px, 1fr) 190px 190px 190px 190px 190px";

const ZERO_CONTAINER_WIDTH_PX = 0;

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function renderGrid() {
  return render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={DECLARED_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) => `${columnId}:${row.name}`}
      renderLead={(row) => <span>{row.name}</span>}
      snapFoldToColumns
    />
  );
}

function renderedRowTemplates(): string[] {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .map((row) => row.style.gridTemplateColumns);
}

describe("GridTable whole-column fold fit — wiring (ISS-4889/ISS-4788)", () => {
  it("puts the fitted template on the header row AND every body row", () => {
    restoreContainerWidth = stubContainerWidthPx(CONTAINER_WIDTH_PX);
    renderGrid();

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates[0]).not.toBe(DECLARED_TEMPLATE);
    expect(templates).toEqual(templates.map(() => FITTED_TEMPLATE));
  });

  it("renders the caller's declared template until the container is really measured", () => {
    restoreContainerWidth = stubContainerWidthPx(ZERO_CONTAINER_WIDTH_PX);
    renderGrid();

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates).toEqual(templates.map(() => DECLARED_TEMPLATE));
  });
});
