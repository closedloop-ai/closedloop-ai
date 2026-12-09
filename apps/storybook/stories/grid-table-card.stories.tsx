import { LabelledStates } from "@repo/app/shared/storybook/story-states";
import { Badge } from "@repo/design-system/components/ui/badge";
import {
  GridEmptyValue,
  GridTableCard,
  GridTableCardHeaderFields,
} from "@repo/design-system/components/ui/grid-table-card";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Data Display/Tables/Grid Table Card",
  component: GridTableCard,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
} satisfies Meta<typeof GridTableCard>;

export default meta;
type Story = StoryObj<typeof meta>;

const HEADER = (
  <div className="flex items-center justify-between gap-2">
    <span className="font-medium text-sm">fix/iss-6386-artifact-cells</span>
    <Badge variant="secondary">Open</Badge>
  </div>
);

export const Default: Story = {
  args: {
    header: HEADER,
    fields: [
      { key: "owner", label: "Owner", value: "Ada Lovelace" },
      { key: "model", label: "Model", value: "claude-opus-5" },
      { key: "sessions", label: "Sessions", value: "4" },
      { key: "updated", label: "Updated", value: "3 days ago" },
    ],
  },
};

export const EmptyFieldsDropped: Story = {
  args: {
    header: HEADER,
    fields: [
      { key: "owner", label: "Owner", value: "Ada Lovelace" },
      { key: "model", label: "Model", value: <GridEmptyValue /> },
      { key: "pr", label: "PR", value: null },
      {
        key: "cost",
        label: "Cost",
        value: <GridEmptyValue alignEnd title="Not yet computed" />,
      },
      { key: "updated", label: "Updated", value: "3 days ago" },
    ],
  },
};

export const AllFieldsEmpty: Story = {
  args: {
    header: HEADER,
    fields: [
      { key: "model", label: "Model", value: <GridEmptyValue /> },
      { key: "pr", label: "PR", value: null },
    ],
  },
};

const EMPTY_VALUE_SENTINEL_ARGS = { header: HEADER, fields: [] };

export const EmptyValueSentinel: Story = {
  args: EMPTY_VALUE_SENTINEL_ARGS,
  render: () => (
    <LabelledStates
      rows={[
        ["Plain", <GridEmptyValue key="plain" />],
        [
          "Explained",
          <GridEmptyValue
            key="explained"
            title="Cost is not computed for this provider"
          />,
        ],
        [
          "End-aligned",
          <div className="flex w-32" key="aligned">
            <GridEmptyValue alignEnd />
          </div>,
        ],
      ]}
    />
  ),
};

export const NamedHeaderAttributes: Story = {
  args: {
    header: (
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="font-medium text-sm">acme/refactor-agent</span>
        <GridTableCardHeaderFields
          fields={[
            {
              key: "type",
              label: "Type",
              value: (
                <span className="font-medium text-muted-foreground text-xs">
                  Tool
                </span>
              ),
            },
            { key: "metric", label: "LOC / $", value: "2.50" },
          ]}
        />
      </div>
    ),
    fields: [
      { key: "source", label: "Source", value: "repo-a" },
      { key: "harness", label: "Harness", value: "Claude" },
    ],
  },
};
