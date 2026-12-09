import { DATA_SYNC_LEVELS } from "@repo/api/src/types/data-sync-level";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { DeviceDataPolicy } from "./device-data-policy";
import {
  DEVICE_DATA_POLICY_PLACEHOLDER_COPY as COPY,
  FIXTURE_DEVICES,
  FIXTURE_LEVEL_ONLY_POLICY,
  FIXTURE_ORG_NAME,
  FIXTURE_REPORTED_POLICY,
} from "./device-data-policy-fixtures";

const meta = {
  title: "Composites/Shared/Data Sync/Device Data Policy",
  tags: ["experimental"],
  component: DeviceDataPolicy,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
  args: {
    copy: COPY,
    machineName: FIXTURE_DEVICES[0].machineName,
    orgName: FIXTURE_ORG_NAME,
    policy: FIXTURE_REPORTED_POLICY,
  },
  argTypes: {
    policy: {
      control: "object",
      description:
        "The policy the device reported, or null when it reported none.",
    },
    machineName: { control: "text" },
    orgName: { control: "text" },
    copy: {
      control: "object",
      description: "Every new string, supplied by the host.",
    },
  },
} satisfies Meta<typeof DeviceDataPolicy>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

async function expectNoEditControl(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  for (const role of ["button", "combobox", "radio", "checkbox", "textbox"]) {
    await expect(canvas.queryAllByRole(role)).toHaveLength(0);
  }
}

export const Reported: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(COPY.reported)).toBeVisible();
    await expect(canvas.getByText("Current level")).toBeVisible();
    await expect(
      canvas.getByText(COPY.directoryScope).parentElement
    ).toHaveTextContent("2");
    await expect(canvas.getByText(FIXTURE_ORG_NAME)).toBeVisible();
    await expectNoEditControl(canvasElement);
    const code = canvas.getAllByRole("treeitem", { name: "~/code" })[0];
    await userEvent.click(code);
    await expect(code).toHaveAttribute("aria-checked", "true");
    await expect(code).toHaveAttribute("data-readonly");
  },
};

export const ReportedDark: Story = { ...Reported, ...DARK };

export const LevelOnly: Story = {
  args: { policy: FIXTURE_LEVEL_ONLY_POLICY },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Current level")).toBeVisible();
    await expect(
      canvas.queryByText(COPY.directoryScope)
    ).not.toBeInTheDocument();
    await expect(canvas.queryByRole("tree")).not.toBeInTheDocument();
  },
};

export const Unreported: Story = {
  args: { policy: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(COPY.unreported)).toBeVisible();
    await expect(
      canvas.getByText(FIXTURE_DEVICES[0].machineName)
    ).toBeVisible();
    await expect(canvas.queryByText("Current level")).not.toBeInTheDocument();
    await expectNoEditControl(canvasElement);
  },
};

export const UnreportedDark: Story = { ...Unreported, ...DARK };

export const AllLevels: Story = {
  render: (args) => (
    <div className="flex flex-col gap-6">
      {DATA_SYNC_LEVELS.map((level) => (
        <DeviceDataPolicy
          {...args}
          key={level}
          policy={{ ...FIXTURE_LEVEL_ONLY_POLICY, level }}
        />
      ))}
    </div>
  ),
};

export const SeveralDevices: Story = {
  render: (args) => (
    <ul className="flex flex-col gap-2">
      {FIXTURE_DEVICES.map((device) => (
        <li className="rounded-lg border p-3" key={device.id}>
          <DeviceDataPolicy
            {...args}
            machineName={device.machineName}
            policy={device.policy}
          />
        </li>
      ))}
    </ul>
  ),
};
