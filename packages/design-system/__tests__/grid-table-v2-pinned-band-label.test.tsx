import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { TableInlineCreateRow } from "@closedloop-ai/design-system/components/ui/table-inline-create-row";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * ISS-14493 IL-29 (Asana precedent, observed 2026-11-19): while a wide table
 * scrolls sideways, a band's label and the inline add row's label stay at the
 * left edge, pinned the way the grid pins its identity column.
 */

type Row = { id: string; name: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", status: "Active" },
  { id: "2", name: "Beta", status: "Draft" },
];
const TEMPLATE = "minmax(280px, 1fr) 130px 130px 304px 220px";
const GROUPS: GridTableV2Group<Row>[] = [
  {
    items: ROWS,
    key: "open",
    label: "Open",
    subgroups: [{ items: ROWS, key: "mine", label: "Mine" }],
  },
];

function renderGrid({
  grouped,
  pinLeadColumn,
}: {
  grouped: boolean;
  pinLeadColumn: boolean;
}) {
  return render(
    <GridTableV2<Row>
      columns={[{ id: "status", label: "Status" }]}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      groups={grouped ? GROUPS : undefined}
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      pinLeadColumn={pinLeadColumn}
      renderAfterRows={
        grouped ? undefined : (
          <TableInlineCreateRow
            active={false}
            gridTemplateColumns={TEMPLATE}
            label="Add issue"
            onActivate={vi.fn()}
            onCancel={vi.fn()}
            onCommit={vi.fn()}
          />
        )
      }
      renderCell={(_columnId, row) => row.status}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

function bandToggle(label: string): HTMLElement {
  const toggle = screen
    .getAllByRole("button")
    .find(
      (button) =>
        button.hasAttribute("data-grid-group-toggle") &&
        button.textContent?.includes(label)
    );
  if (!toggle) {
    throw new Error(`Missing the ${label} band toggle`);
  }
  return toggle;
}

function addRowCell(): HTMLElement {
  const button = screen.getByRole("button", { name: "Add issue" });
  const cell = button.parentElement;
  if (!cell) {
    throw new Error("Missing the add row's cell");
  }
  return cell;
}

describe("ISS-14493 IL-29 pinned band labels", () => {
  it("pins each band's label inside its full-width header when the grid pins its identity column", () => {
    renderGrid({ grouped: true, pinLeadColumn: true });

    for (const label of ["Open", "Mine"]) {
      const pinned = bandToggle(label).querySelector(
        "[data-group-label-pinned]"
      );
      expect(pinned).not.toBeNull();
      expect(pinned).toHaveClass("sticky", "left-(--group-label-inset)");
      expect(pinned).toHaveTextContent(label);
    }
  });

  it("rests the subgroup label at its own deeper inset", () => {
    renderGrid({ grouped: true, pinLeadColumn: true });

    expect(bandToggle("Mine")).toHaveClass(
      "[--group-label-inset:--spacing(10)]"
    );
    expect(bandToggle("Open")).toHaveClass(
      "[--group-label-inset:--spacing(3.5)]"
    );
  });

  it("leaves the band label in the scroll when the grid does not pin", () => {
    renderGrid({ grouped: true, pinLeadColumn: false });

    expect(bandToggle("Open")).toHaveTextContent("Open");
    expect(
      bandToggle("Open").querySelector("[data-group-label-pinned]")
    ).toBeNull();
  });
});

describe("ISS-14493 IL-29 pinned inline add row label", () => {
  it("pins the add row's label cell at the left edge when the grid pins its identity column", () => {
    renderGrid({ grouped: false, pinLeadColumn: true });

    expect(addRowCell()).toHaveClass("sticky", "left-0");
  });

  it("leaves the add row's label cell in the scroll when the grid does not pin", () => {
    renderGrid({ grouped: false, pinLeadColumn: false });

    expect(addRowCell()).toHaveAttribute("role");
    expect(addRowCell()).not.toHaveClass("sticky");
  });
});
