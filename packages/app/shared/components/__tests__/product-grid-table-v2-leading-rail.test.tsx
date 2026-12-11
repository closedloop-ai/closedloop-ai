// @vitest-environment jsdom

import {
  type ProductGridFavoriteController,
  ProductGridTableV2,
} from "@repo/app/shared/components/product-grid-table-v2";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string };

const first: Row = { id: "first", name: "First row" };
const second: Row = { id: "second", name: "Second row" };
const HANDLE_TESTID = "rail-handle";
const favorite: ProductGridFavoriteController<Row> = {
  favoriteIds: new Set<string>(),
  getArtifactId: (row) => row.id,
  getItemLabel: (row) => row.name,
  onChange: () => undefined,
};

function Grid({
  hostHandle,
  template = `${GRID_TABLE_V2_FAVORITE_TRACK} minmax(12rem, 1fr)`,
  withFavorite = true,
}: {
  hostHandle?: boolean;
  template?: string;
  withFavorite?: boolean;
}) {
  return (
    <ProductGridTableV2<Row>
      columns={[]}
      favorite={withFavorite ? favorite : undefined}
      getRowId={(row) => row.id}
      gridTemplateColumns={template}
      isRowSelected={() => false}
      items={[first, second]}
      leadingLabel="Name"
      mode="expanded"
      onRowSelectionToggle={vi.fn()}
      renderCell={() => null}
      renderLead={(row) => row.name}
      rowHandle={
        hostHandle
          ? {
              renderHandle: () => (
                <button data-testid={HANDLE_TESTID} type="button" />
              ),
            }
          : undefined
      }
    />
  );
}

function rowOf(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected row ${id}`);
  }
  return row;
}

describe("ProductGridTableV2 leading rail (ISS-14409)", () => {
  it("draws the star in the favorite track, with no row checkbox", () => {
    render(<Grid />);

    for (const row of [first, second]) {
      expect(within(rowOf(row.id)).queryByRole("checkbox")).toBeNull();
      expect(rowOf(row.id).style.gridTemplateColumns).toMatch(
        new RegExp(`^${GRID_TABLE_V2_FAVORITE_TRACK} `)
      );
    }
    expect(
      within(rowOf(first.id)).getByRole("button", {
        name: `Add ${first.name} to favorites`,
      })
    ).toBeInTheDocument();
  });

  it("puts a host handle ahead of the star, in the same favorite track, before the lead cell", () => {
    render(<Grid hostHandle />);

    const row = rowOf(first.id);
    expect(row.style.gridTemplateColumns).toMatch(
      new RegExp(`^${GRID_TABLE_V2_FAVORITE_TRACK} `)
    );
    const handle = within(row).getByTestId(HANDLE_TESTID);
    const star = within(row).getByRole("button", {
      name: `Add ${first.name} to favorites`,
    });
    const lead = row.querySelector("[data-grid-lead-cell]");
    const order = Array.from(
      row.querySelectorAll<HTMLElement>(
        `[data-testid="${HANDLE_TESTID}"], [aria-label="Add ${first.name} to favorites"], [data-grid-lead-cell]`
      )
    );
    expect(order).toEqual([handle, star, lead]);
    expect(within(row).queryByRole("checkbox")).toBeNull();
  });

  it("leaves a grid with neither a star nor a handle without a leading rail", () => {
    render(<Grid template="minmax(12rem, 1fr)" withFavorite={false} />);

    expect(rowOf(first.id).style.gridTemplateColumns).toBe(
      "minmax(12rem, 1fr)"
    );
    expect(screen.queryByTestId(HANDLE_TESTID)).toBeNull();
  });

  it("adds no second favorite track to a template that already leads with one", () => {
    const template = `${GRID_TABLE_V2_FAVORITE_TRACK} 280px 1fr`;
    render(<Grid hostHandle template={template} />);

    expect(rowOf(first.id).style.gridTemplateColumns).toBe(template);
  });

  it("drops a host's own leading star track when the grid has no star, keeping the columns under their headers", () => {
    render(
      <ProductGridTableV2<Row>
        columns={[]}
        getRowId={(row) => row.id}
        gridTemplateColumns={`${GRID_TABLE_V2_FAVORITE_TRACK} minmax(12rem, 1fr)`}
        items={[first, second]}
        leadingLabel="Name"
        mode="expanded"
        renderCell={() => null}
        renderLead={(row) => row.name}
      />
    );

    expect(rowOf(first.id).style.gridTemplateColumns).toBe(
      "minmax(12rem, 1fr)"
    );
  });
});
