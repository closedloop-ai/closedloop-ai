import {
  AriaSort,
  getAriaSort,
} from "@closedloop-ai/design-system/components/ui/sortable-column-header";
import {
  TableGridHeaderV2,
  type TableGridHeaderV2Column,
} from "@closedloop-ai/design-system/components/ui/table-grid-header-v2";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const SORTED_COLUMN_ID = "updated";
const INACTIVE_COLUMN_ID = "status";
const STATIC_COLUMN_ID = "ratio";

const SORTED_NAME = /Updated/;
const INACTIVE_NAME = /Status/;
const STATIC_NAME = /Ratio/;

const GRID_COLUMNS = [
  { id: INACTIVE_COLUMN_ID, label: "Status", sortable: true },
  { id: SORTED_COLUMN_ID, label: "Updated", sortable: true },
  { id: STATIC_COLUMN_ID, label: "Ratio" },
] as const satisfies readonly TableGridHeaderV2Column[];

const GRID_TEMPLATE_COLUMNS = "200px repeat(3, 160px)";

describe("getAriaSort", () => {
  it("announces a direction only for the active column", () => {
    expect(getAriaSort(true, "asc")).toBe("ascending");
    expect(getAriaSort(true, "desc")).toBe("descending");
  });

  it("returns the explicit none for an inactive column, in either direction", () => {
    expect(getAriaSort(false, "asc")).toBe("none");
    expect(getAriaSort(false, "desc")).toBe("none");
  });

  it("never returns undefined, which is what absent would mean", () => {
    expect(getAriaSort(false, "desc")).toBeDefined();
    expect(AriaSort.None).toBe("none");
  });
});

describe("TableGridHeaderV2 rendered sort state", () => {
  it("withholds aria-sort entirely from a column that is not sortable", () => {
    render(
      // biome-ignore lint/a11y/useSemanticElements: see above — a `<table>` here would not be the context under test.
      <div role="grid">
        <TableGridHeaderV2
          columns={GRID_COLUMNS}
          gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
          insideAriaTable={true}
          onSort={vi.fn()}
          sortBy={SORTED_COLUMN_ID}
          sortDir="desc"
        />
      </div>
    );

    const grid = within(screen.getByRole("grid"));
    const staticHeader = grid.getByRole("columnheader", { name: STATIC_NAME });

    expect(staticHeader).toHaveAttribute("aria-colindex");
    expect(staticHeader).not.toHaveAttribute("aria-sort");

    expect(
      grid.getByRole("columnheader", { name: SORTED_NAME })
    ).toHaveAttribute("aria-sort", "descending");
    expect(
      grid.getByRole("columnheader", { name: INACTIVE_NAME })
    ).toHaveAttribute("aria-sort", AriaSort.None);
  });
});
