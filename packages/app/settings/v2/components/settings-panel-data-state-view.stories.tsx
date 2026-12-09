import type { Meta, StoryObj } from "@storybook/react";
import { KeyRoundIcon } from "lucide-react";
import { fn } from "storybook/test";
import { SettingsPanelDataState } from "../lib/settings-panel-data-state";
import { SettingsPanelDataStateView } from "./settings-panel-data-state-view";

const EMPTY_COPY = {
  description: "Create a key to connect an MCP client or a REST integration.",
  icon: KeyRoundIcon,
  title: "No API keys yet",
};

const meta = {
  title: "Composites v1.0/Settings/Settings Panel Data State View",
  component: SettingsPanelDataStateView,
  tags: ["deprecated", "autodocs"],
  args: {
    empty: EMPTY_COPY,
    onRetry: fn(),
    state: SettingsPanelDataState.Failed,
    subject: "your API keys",
  },
} satisfies Meta<typeof SettingsPanelDataStateView>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  args: { state: SettingsPanelDataState.Loading },
};

export const Empty: Story = {
  args: { state: SettingsPanelDataState.Empty },
};

export const Forbidden: Story = {
  args: { state: SettingsPanelDataState.Forbidden },
};

export const Unavailable: Story = {
  args: { state: SettingsPanelDataState.Unavailable },
};

export const Failed: Story = {
  args: { state: SettingsPanelDataState.Failed },
};

export const FailedWithoutEmptyCopy: Story = {
  args: { empty: undefined, subject: "your Labs settings" },
};
