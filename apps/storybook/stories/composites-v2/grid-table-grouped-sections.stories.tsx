import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { GroupedSectionsHarness } from "../grid-table-v2-grouped-sections-demo";
import { ROWS } from "../grid-table-v2-story-model";
import {
  type GridTableTreeLayoutRow,
  TREE_LAYOUT_ROOTS,
} from "../support/grid-table-tree-layout-fixtures";
import {
  Dark as narrowDarkStory,
  NarrowDefault as narrowDefaultStory,
  GroupedSelectable as narrowGroupedSelectableStory,
  Grouped as narrowGroupedStory,
  NestedControl as narrowNestedControlStory,
  NestedGroupsAndEmptyGroup as narrowNestedGroupsAndEmptyGroupStory,
  NestedRows as narrowNestedRowsStory,
  SelectableTree as narrowSelectableTreeStory,
  Selected as narrowSelectedStory,
} from "../support/grid-table-v2-narrow-list-stories";

const meta = {
  title: "Composites/Shared/Artifact List/Grid Table Grouped Sections",
  tags: ["stable"],
  component: GridTableV2,
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta<typeof GridTableV2>;

export default meta;
type Story = StoryObj;

// No controls: each fixture composition isolates one grouped-section state.
export const Default: Story = {
  render: () => <GroupedSectionsHarness initialGroupBy="status" />,
};
export const ClosedBand: Story = {
  render: () => (
    <GroupedSectionsHarness initialGroupBy="status" initiallyClosed />
  ),
};
export const RootOnlyDescendants: Story = {
  render: () => <GroupedSectionsHarness initialGroupBy="status" nestedRows />,
};
export const WindowedPopulation: Story = {
  render: () => (
    <GroupedSectionsHarness initialGroupBy="status" population="windowed" />
  ),
};
export const UnknownPopulation: Story = {
  render: () => (
    <GroupedSectionsHarness initialGroupBy="status" population="unknown" />
  ),
};
export const GroupedNarrow: Story = {
  render: () => (
    <GroupedSectionsHarness compact initialGroupBy="status" nestedRows />
  ),
  globals: { viewport: { value: "390-844" } },
};
export const NarrowDefault: Story = narrowDefaultStory;
export const Grouped: Story = narrowGroupedStory;
export const NestedGroupsAndEmptyGroup: Story =
  narrowNestedGroupsAndEmptyGroupStory;
export const NestedRows: Story = narrowNestedRowsStory;
export const Selected: Story = narrowSelectedStory;
export const NestedControl: Story = narrowNestedControlStory;
export const GroupedSelectable: Story = narrowGroupedSelectableStory;
export const SelectableTree: Story = narrowSelectableTreeStory;
export const Dark: Story = narrowDarkStory;
export const DefaultTreeLead: Story = {
  globals: { viewport: { value: "390-844" } },
  render: () => <TreeLayoutGrid compactTreeLead={false} narrow width={390} />,
  play: async ({ canvasElement }) =>
    assertTreeLayout(canvasElement, false, 390),
};
export const CompactTree390: Story = {
  globals: { viewport: { value: "390-844" } },
  render: () => <TreeLayoutGrid compactTreeLead narrow width={390} />,
  play: async ({ canvasElement }) => assertTreeLayout(canvasElement, true, 390),
};
export const CompactTree767: Story = {
  globals: { viewport: { value: "767-844" } },
  render: () => <TreeLayoutGrid compactTreeLead narrow width={767} />,
  play: async ({ canvasElement }) => assertTreeLayout(canvasElement, true, 767),
};
export const WideTree768: Story = {
  globals: { viewport: { value: "768-844" } },
  render: () => <TreeLayoutGrid compactTreeLead narrow={false} width={768} />,
  play: async ({ canvasElement }) =>
    assertTreeLayout(canvasElement, false, 768),
};
export const CollapseReconcilesSelection: Story = {
  render: () => <GroupedSectionsHarness initialGroupBy="status" />,
  play: async ({ canvasElement }) => {
    const first = ROWS[0];
    const second = ROWS[1];
    if (!(first && second)) {
      throw new Error("Expected two grouped selection fixtures");
    }

    await selectAdjacentRowRange(canvasElement, first.id);
    await expect(gridRow(canvasElement, first.id)).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(gridRow(canvasElement, second.id)).toHaveAttribute(
      "aria-selected",
      "true"
    );

    const toggle = groupToggle(canvasElement, first.status);
    await userEvent.click(toggle);
    await expect(
      canvasElement.querySelector(`[data-grid-row-id="${first.id}"]`)
    ).toBeNull();
    await userEvent.click(toggle);

    await expect(gridRow(canvasElement, first.id)).toHaveAttribute(
      "aria-selected",
      "false"
    );
    await expect(gridRow(canvasElement, second.id)).toHaveAttribute(
      "aria-selected",
      "true"
    );
  },
};

function gridRow(canvasElement: HTMLElement, rowId: string): HTMLElement {
  const row = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`Expected grid row ${rowId}`);
  }
  return row;
}

function groupToggle(canvasElement: HTMLElement, label: string): HTMLElement {
  return within(canvasElement).getByRole("button", {
    name: new RegExp(label),
  });
}

async function selectAdjacentRowRange(
  canvasElement: HTMLElement,
  firstRowId: string
): Promise<void> {
  await userEvent.click(rowCell(canvasElement, firstRowId));
  await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
}

function TreeLayoutGrid({
  compactTreeLead,
  narrow,
  width,
}: {
  compactTreeLead: boolean;
  narrow: boolean;
  width: number;
}) {
  return (
    <div
      className="min-h-screen bg-background p-4"
      data-tree-layout-frame=""
      style={{ width }}
    >
      <GridTableV2<GridTableTreeLayoutRow>
        columns={narrow ? [] : [{ id: "status", label: "Status" }]}
        compactTreeLead={compactTreeLead}
        defaultExpandedRowIds={["tree-parent", "tree-child"]}
        getChildren={(row) => row.children}
        getRowId={(row) => row.id}
        gridTemplateColumns="minmax(240px, 1fr) 160px"
        items={TREE_LAYOUT_ROOTS}
        leadingLabel="Artifact"
        mode={narrow ? "compact" : "expanded"}
        renderCell={(_columnId, row) => row.status}
        renderLead={(row) => (
          <span className="block min-w-0 truncate" data-tree-title="">
            {row.name}
          </span>
        )}
      />
    </div>
  );
}

async function assertTreeLayout(
  canvasElement: HTMLElement,
  compact: boolean,
  expectedWidth: number
) {
  const parent = gridRow(canvasElement, "tree-parent");
  const leaf = gridRow(canvasElement, "tree-leaf");
  const grandchild = gridRow(canvasElement, "tree-grandchild");
  await expect(grandchild).toHaveAttribute("aria-level", "3");
  const placeholder = leaf.querySelector("[data-grid-tree-placeholder]");
  await expect(placeholder === null).toBe(compact);
  const disclosure = within(parent).getByRole("button", {
    name: "Collapse row",
  });
  const grandchildTitle =
    grandchild.querySelector<HTMLElement>("[data-tree-title]");
  if (!grandchildTitle) {
    throw new Error("Expected the third-level title");
  }
  const frame = canvasElement.querySelector<HTMLElement>(
    "[data-tree-layout-frame]"
  );
  if (!frame) {
    throw new Error("Expected the tree layout frame");
  }
  if (frame.getBoundingClientRect().width > 0) {
    await expect(frame.getBoundingClientRect().width).toBe(expectedWidth);
  }
  if (frame.getBoundingClientRect().width > 0 && compact) {
    await expect(disclosure.getBoundingClientRect().width).toBeLessThanOrEqual(
      24
    );
    await expect(grandchildTitle.getBoundingClientRect().width).toBeGreaterThan(
      100
    );
    const titleLeft = (rowId: string) =>
      gridRow(canvasElement, rowId)
        .querySelector<HTMLElement>("[data-tree-title]")
        ?.getBoundingClientRect().left ?? Number.NaN;
    await expect(titleLeft("tree-child")).toBeGreaterThanOrEqual(
      titleLeft("tree-parent")
    );
    await expect(titleLeft("tree-grandchild")).toBeGreaterThanOrEqual(
      titleLeft("tree-child")
    );
  }
}

function rowCell(canvasElement: HTMLElement, rowId: string): HTMLElement {
  const cell = gridRow(canvasElement, rowId).querySelector<HTMLElement>(
    '[data-column-id="status"]'
  );
  if (!cell) {
    throw new Error(`Expected selectable cell for ${rowId}`);
  }
  return cell;
}
