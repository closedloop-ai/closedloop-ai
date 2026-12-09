/**
 * A grouped row's lead is the 12px base plus exactly ONE disclosure track
 * (ISS-14817, Marisol Ashgrove: "keep the disclosure track and remove the 12px").
 * When the tree lead reserves that track itself, the band inset must not add a
 * second one (tamsinb review on #10288).
 */

import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  GROUPED_ROW_LEAD_INSET_CLASS,
  GROUPED_TREE_ROW_LEAD_INSET_CLASS,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2-grouped-rows";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string; children?: Row[] };

const CHILD: Row = { id: "1a", name: "Child" };
const PARENT: Row = { children: [CHILD], id: "1", name: "Parent" };
const LEAF: Row = { id: "2", name: "Leaf" };

const TRACK_SELECTOR =
  "[data-grid-tree-disclosure], [data-grid-tree-placeholder]";

function renderGrouped(items: Row[]) {
  const groups: GridTableV2Group<Row>[] = [
    { items, key: "band", label: "Band" },
  ];
  return render(
    <GridTableV2<Row>
      columns={[]}
      getChildren={(row) => row.children}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(200px, 1fr)"
      groups={groups}
      items={items}
      leadingLabel="Name"
      renderCell={() => null}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

function bandOf(container: HTMLElement): HTMLElement {
  const band = container
    .querySelector("[data-grid-row]")
    ?.closest<HTMLElement>("[data-grid-cell-id]");
  if (!band) {
    throw new Error("expected a grouped band");
  }
  return band;
}

describe("grouped GridTableV2 lead inset", () => {
  it("gives a band with a parent row the base inset only, so each lead keeps one track", () => {
    const { container } = renderGrouped([PARENT, LEAF]);
    const band = bandOf(container);

    expect(band).toHaveClass(GROUPED_TREE_ROW_LEAD_INSET_CLASS);
    expect(band).not.toHaveClass(GROUPED_ROW_LEAD_INSET_CLASS);
    for (const lead of container.querySelectorAll("[data-grid-lead-cell]")) {
      expect(lead.querySelectorAll(TRACK_SELECTOR)).toHaveLength(1);
    }
  });

  it("keeps the track in the band inset when no row reserves one", () => {
    const { container } = renderGrouped([LEAF]);
    const band = bandOf(container);

    expect(band).toHaveClass(GROUPED_ROW_LEAD_INSET_CLASS);
    expect(band).not.toHaveClass(GROUPED_TREE_ROW_LEAD_INSET_CLASS);
    expect(container.querySelectorAll(TRACK_SELECTOR)).toHaveLength(0);
  });
});
