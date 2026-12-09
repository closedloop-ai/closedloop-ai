import { TableGroupMenu } from "@repo/design-system/components/ui/table-group-menu-v2";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";

const GROUP_OPTIONS = [
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
];

const GROUPED_BY_STATUS: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Custom,
    showEmptyGroups: false,
  },
};

const ADD_SUBGROUP_PATTERN = /Add subgroup/;

const meta = {
  title: "Composites/Shared/Artifact List/Table Group Menu",
  component: TableGroupMenu,
  tags: ["stable"],
  args: {
    groupOrderable: true,
    maxGroupLevels: 2,
    onGroupingChange: fn(),
  },
  argTypes: {
    groupOrderable: { control: "boolean" },
    maxGroupLevels: { control: "inline-radio", options: [1, 2] },
  },
  render: (args) => <GroupMenuHost {...args} />,
} satisfies Meta<typeof TableGroupMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: {
    grouping: GROUPED_BY_STATUS,
    options: GROUP_OPTIONS,
  },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.getByRole("button", { name: ADD_SUBGROUP_PATTERN })
    ).toBeVisible();
  },
};

export const SingleLevel: Story = {
  args: {
    grouping: GROUPED_BY_STATUS,
    maxGroupLevels: 1,
    options: GROUP_OPTIONS,
  },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeVisible();
    await expect(
      body.queryByRole("button", { name: ADD_SUBGROUP_PATTERN })
    ).toBeNull();
  },
};

export const FixedOrder: Story = {
  args: {
    groupOrderable: false,
    grouping: GROUPED_BY_STATUS,
    options: GROUP_OPTIONS,
  },
  play: async ({ canvasElement }) => {
    await openMenu(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      body.getByRole("combobox", { name: "Primary grouping field" })
    ).toBeVisible();
    await expect(
      body.queryByRole("combobox", { name: "Primary group order" })
    ).toBeNull();
  },
};

function GroupMenuHost(props: React.ComponentProps<typeof TableGroupMenu>) {
  const [grouping, setGrouping] = useState(props.grouping);
  return (
    <TableGroupMenu
      {...props}
      grouping={grouping}
      onGroupingChange={(next) => {
        setGrouping(next);
        props.onGroupingChange(next);
      }}
    />
  );
}

async function openMenu(canvasElement: HTMLElement) {
  await userEvent.click(
    within(canvasElement).getByRole("button", { name: "Groups: 1" })
  );
}
