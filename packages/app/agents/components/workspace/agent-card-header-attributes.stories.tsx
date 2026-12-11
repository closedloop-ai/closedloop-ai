import {
  type AgentComponent,
  AgentComponentKind,
} from "@repo/api/src/types/agent-component";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import type { GridTableColumn } from "@repo/design-system/components/ui/grid-table";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, within } from "storybook/test";
import { KindLabel } from "../../lib/component-meta";
import { AgentCardHeaderAttributes } from "./agent-card-header-attributes";
import { makeComponent } from "./agent-component-fixtures";
import { LocPerDollarColumnValue } from "./loc-per-dollar-cell";

const CARD_COLUMNS: readonly GridTableColumn[] = [
  { id: "type", label: "Type", sortable: true },
  { id: "metric", label: LOC_PER_DOLLAR_LABEL, sortable: true },
];

const TOOL_COMPONENT = makeComponent({
  id: "uuid-iss-5532",
  kind: AgentComponentKind.Tool,
  locPerDollar: 2.5,
  name: "acme/refactor-tool",
  slug: "tool::refactor-tool",
});

function renderCardCell(columnId: string, item: AgentComponent): ReactNode {
  if (columnId === "type") {
    return <KindLabel kind={item.kind} />;
  }
  return <LocPerDollarColumnValue value={item.locPerDollar} />;
}

function CardHeaderFrame({
  children,
  width = "20rem",
}: Readonly<{ children: ReactNode; width?: string }>) {
  return (
    <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
      <div className="flex min-w-0 flex-col gap-1.5" style={{ width }}>
        <span className="truncate font-medium text-sm">
          {TOOL_COMPONENT.name}
        </span>
        {children}
      </div>
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Agents/Workspace/Agent Card Header Attributes",
  component: AgentCardHeaderAttributes,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    columns: CARD_COLUMNS,
    item: TOOL_COMPONENT,
    renderCellForItem: renderCardCell,
    showMetric: true,
    showType: true,
  },
  decorators: [
    (Story) => (
      <CardHeaderFrame>
        <Story />
      </CardHeaderFrame>
    ),
  ],
} satisfies Meta<typeof AgentCardHeaderAttributes>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Labelled: Story = {
  args: { labelledAttributes: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const terms = canvas.getAllByRole("term").map((el) => el.textContent);
    await expect(terms).toEqual(["Type", LOC_PER_DOLLAR_LABEL]);
    await expect(canvas.getAllByRole("definition")).toHaveLength(2);
  },
};

export const Unlabelled: Story = {
  args: { labelledAttributes: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("Type")).toBeNull();
  },
};

export const LabelledWithoutMetric: Story = {
  args: { labelledAttributes: true, showMetric: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const terms = canvas.getAllByRole("term").map((el) => el.textContent);
    await expect(terms).toEqual(["Type"]);
    await expect(canvas.queryByText(LOC_PER_DOLLAR_LABEL)).toBeNull();
  },
};

export const LabelledWithoutType: Story = {
  args: { labelledAttributes: true, showType: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByText("Type")).toBeNull();
    const terms = canvas.getAllByRole("term");
    await expect(terms).toHaveLength(1);
    await expect(terms[0]).toHaveTextContent(LOC_PER_DOLLAR_LABEL);
  },
};

export const GateComparison: Story = {
  decorators: [],
  parameters: {
    controls: { exclude: ["labelledAttributes"] },
  },
  render: (args) => (
    <div className="flex flex-wrap gap-4">
      <CardHeaderFrame>
        <AgentCardHeaderAttributes {...args} labelledAttributes={false} />
      </CardHeaderFrame>
      <CardHeaderFrame>
        <AgentCardHeaderAttributes {...args} labelledAttributes />
      </CardHeaderFrame>
    </div>
  ),
};

export const NarrowWidth: Story = {
  args: { labelledAttributes: true },
  decorators: [],
  render: (args) => (
    <CardHeaderFrame width="9rem">
      <AgentCardHeaderAttributes {...args} />
    </CardHeaderFrame>
  ),
};

export const NarrowWidthLongMetric: Story = {
  args: {
    labelledAttributes: true,
    item: makeComponent({
      id: "uuid-iss-5532-wide",
      kind: AgentComponentKind.Tool,
      locPerDollar: 1234.5,
      name: "acme/refactor-tool",
    }),
  },
  decorators: [],
  render: (args) => (
    <CardHeaderFrame width="9rem">
      <AgentCardHeaderAttributes {...args} />
    </CardHeaderFrame>
  ),
};
