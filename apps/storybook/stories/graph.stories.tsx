import { workflowData } from "@repo/app/agents/lib/session-mock-data";
import { Graph } from "@repo/design-system/components/ui/primitives/graph";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const links = workflowData.cooccurrence.map((link) => ({
  source: link.source,
  target: link.target,
  weight: link.weight,
  label: `${String(link.weight)}x`,
}));

const nodes = [...new Set(links.flatMap((link) => [link.source, link.target]))]
  .map((id) => ({
    id,
    label: id.charAt(0).toUpperCase() + id.slice(1),
    value: links
      .filter((link) => link.source === id || link.target === id)
      .reduce((total, link) => total + link.weight, 0),
  }))
  .sort((left, right) => right.value - left.value);

const meta: Meta<typeof Graph> = {
  title: "Primitives v1.0/Charts/Graph",
  component: Graph,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="h-[340px] w-full overflow-hidden rounded-lg border p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    nodes,
    links,
    ariaLabel: "Workflow graph",
    legendLabel: "Agent types",
    edgeLegendLabel: "A hands off to B",
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("No data")).not.toBeInTheDocument();
    await expect(canvas.getAllByText(nodes[0].label).length).toBeGreaterThan(0);
  },
};
