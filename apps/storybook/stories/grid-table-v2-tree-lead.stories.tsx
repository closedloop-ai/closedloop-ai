// biome-ignore-all lint/a11y/useFocusableInteractive: in the APG treegrid pattern the roving tab stop is on the CELL, never the row — giving each `row` a tabindex would add a second tab stop and break the model.
// biome-ignore-all lint/a11y/useSemanticElements: a CSS-grid treegrid cannot be a real <table>; these are the roles `GridTableV2` itself renders.
import { GridTableV2TreeLead } from "@repo/design-system/components/ui/grid-table-v2-tree-lead";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Grid Table V2 Tree Lead",
  component: GridTableV2TreeLead,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableV2TreeLead>;

export default meta;

type Story = StoryObj<typeof meta>;

const EXPAND_LABEL = "Expand row";
const COLLAPSE_LABEL = "Collapse row";

const PARENT_LABEL = "Parent row";
const CHILD_LABEL = "Child row";
const LEAF_LABEL = "Leaf row";

export const InGrid: Story = {
  args: { onToggle: () => undefined, tree: buildTree({ isExpanded: false }) },
  render: () => <TreeLeadStory declaresExpandedState={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const control = canvas.getByRole("button", { name: EXPAND_LABEL });

    await expect(control).not.toHaveAttribute("aria-expanded");
    await expect(
      canvas.getByRole("row", { name: PARENT_LABEL })
    ).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(control);

    await expect(
      canvas.getByRole("row", { name: PARENT_LABEL })
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      canvas.getByRole("button", { name: COLLAPSE_LABEL })
    ).not.toHaveAttribute("aria-expanded");

    await expect(canvas.getByText(CHILD_LABEL)).toBeInTheDocument();
  },
};

export const InCardFallback: Story = {
  args: { onToggle: () => undefined, tree: buildTree({ isExpanded: false }) },
  render: () => <TreeLeadStory declaresExpandedState />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.queryAllByRole("row")).toHaveLength(0);

    const control = canvas.getByRole("button", { name: EXPAND_LABEL });
    await expect(control).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(control);
    await expect(
      canvas.getByRole("button", { name: COLLAPSE_LABEL })
    ).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText(CHILD_LABEL)).toBeInTheDocument();
  },
};

export const Leaf: Story = {
  args: {
    onToggle: () => undefined,
    tree: buildTree({ hasChildren: false, isExpanded: false }),
  },
  render: () => (
    <main className="min-h-screen bg-background p-8">
      <GridTableV2TreeLead
        onToggle={() => undefined}
        tree={buildTree({ hasChildren: false, isExpanded: false })}
      >
        <span>{LEAF_LABEL}</span>
      </GridTableV2TreeLead>
    </main>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.queryAllByRole("button")).toHaveLength(0);
    await expect(canvas.getByText(LEAF_LABEL)).toBeInTheDocument();

    const spacer = canvasElement.querySelector('[aria-hidden="true"]');
    await expect(spacer).toHaveClass("size-icon-lg");
  },
};

function buildTree({
  hasChildren = true,
  isExpanded,
}: {
  hasChildren?: boolean;
  isExpanded: boolean;
}) {
  return { hasChildren, isExpanded, level: 1, posInSet: 1, setSize: 1 };
}

function TreeLeadStory({
  declaresExpandedState,
}: {
  declaresExpandedState: boolean;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const tree = buildTree({ isExpanded });
  const control = (
    <GridTableV2TreeLead
      declaresExpandedState={declaresExpandedState}
      onToggle={setIsExpanded}
      tree={tree}
    >
      <span>{PARENT_LABEL}</span>
    </GridTableV2TreeLead>
  );

  if (!declaresExpandedState) {
    return (
      <main className="min-h-screen bg-background p-8">
        <div
          aria-label="Artifacts"
          className="overflow-hidden rounded-md border"
          role="treegrid"
        >
          <div
            aria-expanded={isExpanded}
            aria-label={PARENT_LABEL}
            aria-level={1}
            className="border-b px-3 py-2"
            role="row"
          >
            {control}
          </div>
          {isExpanded ? (
            <div
              aria-label={CHILD_LABEL}
              aria-level={2}
              className="px-3 py-2 pl-10"
              role="row"
            >
              <span>{CHILD_LABEL}</span>
            </div>
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background p-8">
      <div className="flex flex-col gap-3">
        {control}
        {isExpanded ? <span className="pl-10">{CHILD_LABEL}</span> : null}
      </div>
    </main>
  );
}
