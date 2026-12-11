import {
  GRID_TABLE_V2_FAVORITE_TRACK,
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { stubContainerWidthPx } from "./fixtures/container-width";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha" },
  { id: "2", name: "Beta" },
];

const COLUMNS: GridTableV2Column[] = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "repo", label: "Repo" },
  { id: "cost", label: "Cost" },
  { id: "updated", label: "Updated" },
];

const DECLARED_TEMPLATE = "240px 190px 190px 190px 190px 190px";

const CONTAINER_WIDTH_PX = 500;

const FITTED_TEMPLATE = "310px 190px 190px 190px 190px 190px";

const DECLARED_TEMPLATE_WITH_UTILITY = `${GRID_TABLE_V2_FAVORITE_TRACK} ${DECLARED_TEMPLATE}`;

const FITTED_TEMPLATE_WITH_UTILITY = `${GRID_TABLE_V2_FAVORITE_TRACK} 274px 190px 190px 190px 190px 190px`;

const WRONGLY_FITTED_UTILITY_TRACK = "70px";

const ZERO_CONTAINER_WIDTH_PX = 0;

const UTILITY_CONTROL_LABEL = "Favorite";

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("GridTableV2 whole-column fold fit (ISS-4889/ISS-8909)", () => {
  it("puts the fitted template on the header row AND every body row", () => {
    restoreContainerWidth = stubContainerWidthPx(CONTAINER_WIDTH_PX);
    renderGrid({ snapFoldToColumns: true });

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates[0]).not.toBe(DECLARED_TEMPLATE);
    expect(templates).toEqual(templates.map(() => FITTED_TEMPLATE));
  });

  it("leaves the caller's template alone without the opt-in", () => {
    restoreContainerWidth = stubContainerWidthPx(CONTAINER_WIDTH_PX);
    renderGrid({});

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates).toEqual(templates.map(() => DECLARED_TEMPLATE));
  });

  it("absorbs the leftover into the identity track, never the utility track", () => {
    restoreContainerWidth = stubContainerWidthPx(CONTAINER_WIDTH_PX);
    renderGrid({
      gridTemplateColumns: DECLARED_TEMPLATE_WITH_UTILITY,
      leadingUtilityLabel: UTILITY_CONTROL_LABEL,
      renderLeadingUtility: () => (
        <button type="button">{UTILITY_CONTROL_LABEL}</button>
      ),
      snapFoldToColumns: true,
    });

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates).toEqual(
      templates.map(() => FITTED_TEMPLATE_WITH_UTILITY)
    );
    for (const template of templates) {
      expect(template.startsWith(`${GRID_TABLE_V2_FAVORITE_TRACK} `)).toBe(
        true
      );
      expect(template.startsWith(WRONGLY_FITTED_UTILITY_TRACK)).toBe(false);
    }
  });

  it("renders the caller's declared template until the container is really measured", () => {
    restoreContainerWidth = stubContainerWidthPx(ZERO_CONTAINER_WIDTH_PX);
    renderGrid({ snapFoldToColumns: true });

    const templates = renderedRowTemplates();
    expect(templates).toHaveLength(ROWS.length + 1);
    expect(templates).toEqual(templates.map(() => DECLARED_TEMPLATE));
  });
});

function renderedRowTemplates(): string[] {
  return screen.getAllByRole("row").map((row) => row.style.gridTemplateColumns);
}

function renderGrid(
  overrides: Partial<React.ComponentProps<typeof GridTableV2<Row>>>
) {
  render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={DECLARED_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      renderCell={(columnId) => columnId}
      renderLead={(row) => <span>{row.name}</span>}
      {...overrides}
    />
  );
}
