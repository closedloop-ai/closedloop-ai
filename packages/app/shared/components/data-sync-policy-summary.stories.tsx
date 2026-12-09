import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { DataSyncPolicySummary } from "./data-sync-policy-summary";

const PLACEHOLDER = {
  directoryScopeLabel: "Placeholder: directories in scope label",
  appliesToLabel: "Placeholder: applies to label",
  machineName: "Placeholder: machine name",
  orgName: "Placeholder: organization name",
} as const;

const DIRECTORY_SCOPE = {
  label: PLACEHOLDER.directoryScopeLabel,
  count: 3,
};

const APPLIES_TO_BOTH = {
  label: PLACEHOLDER.appliesToLabel,
  machineName: PLACEHOLDER.machineName,
  orgName: PLACEHOLDER.orgName,
};

const UNSET_MESSAGE = /This device has not saved a sync choice yet/;
const CURRENT_LEVEL = "Current level";

const meta = {
  title: "Composites/Shared/Data Sync/Data Sync Policy Summary",
  tags: ["experimental"],
  component: DataSyncPolicySummary,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
  args: {
    level: DataSyncLevel.Full,
    directoryScope: DIRECTORY_SCOPE,
    appliesTo: APPLIES_TO_BOTH,
  },
  argTypes: {
    level: {
      control: "select",
      options: [null, ...DATA_SYNC_LEVELS],
      description:
        "The level in force, or null when this device has not saved a choice.",
    },
    directoryScope: {
      control: "object",
      description:
        "Optional: how many directories the policy covers, and the row's label. Supplied by the host.",
    },
    appliesTo: {
      control: "object",
      description:
        "Optional: the machine and/or organization the policy applies to, and the row's label. Supplied by the host.",
    },
  },
} satisfies Meta<typeof DataSyncPolicySummary>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(CURRENT_LEVEL)).toBeVisible();
    await expect(
      canvas.getByText(PLACEHOLDER.directoryScopeLabel).parentElement
    ).toHaveTextContent("3");
    await expect(canvas.getByText(PLACEHOLDER.machineName)).toBeVisible();
    await expect(canvas.getByText(PLACEHOLDER.orgName)).toBeVisible();
  },
};

export const DefaultDark: Story = { ...Default, ...DARK };

export const Unset: Story = {
  args: { level: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(UNSET_MESSAGE)).toBeVisible();
    await expect(canvas.queryByText(CURRENT_LEVEL)).not.toBeInTheDocument();
    await expect(
      canvas.queryByText(PLACEHOLDER.directoryScopeLabel)
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByText(PLACEHOLDER.machineName)
    ).not.toBeInTheDocument();
  },
};

export const UnsetDark: Story = { ...Unset, ...DARK };

export const LevelOnly: Story = {
  args: { directoryScope: undefined, appliesTo: undefined },
};

export const Redacted: Story = { args: { level: DataSyncLevel.Redacted } };
export const MetadataOnly: Story = { args: { level: DataSyncLevel.Metadata } };

export const Off: Story = { args: { level: DataSyncLevel.Off } };

export const NoDirectories: Story = {
  args: { directoryScope: { ...DIRECTORY_SCOPE, count: 0 } },
};

export const OneDirectory: Story = {
  args: { directoryScope: { ...DIRECTORY_SCOPE, count: 1 } },
};

export const ManyDirectories: Story = {
  args: { directoryScope: { ...DIRECTORY_SCOPE, count: 248 } },
};

export const MachineOnly: Story = {
  args: {
    appliesTo: {
      label: PLACEHOLDER.appliesToLabel,
      machineName: PLACEHOLDER.machineName,
    },
  },
};

export const OrganizationOnly: Story = {
  args: {
    appliesTo: {
      label: PLACEHOLDER.appliesToLabel,
      orgName: PLACEHOLDER.orgName,
    },
  },
};
