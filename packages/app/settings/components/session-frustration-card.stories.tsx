import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import {
  SessionFrustrationErrorState,
  SessionFrustrationLoadingState,
  SessionFrustrationToggleCard,
} from "./session-frustration-card";

const meta = {
  title: "Composites v1.0/Settings/Session Frustration Card",
  component: SessionFrustrationToggleCard,
  tags: ["deprecated", "autodocs"],
  args: {
    checked: false,
    isSaving: false,
    hasSaveError: false,
    onToggle: fn(),
  },
} satisfies Meta<typeof SessionFrustrationToggleCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Disabled: Story = {};

export const Enabled: Story = {
  args: {
    checked: true,
  },
};

export const Saving: Story = {
  args: {
    checked: true,
    isSaving: true,
  },
};

export const SaveError: Story = {
  args: {
    hasSaveError: true,
  },
};

export const Loading: Story = {
  render: () => <SessionFrustrationLoadingState />,
};

export const LoadError: Story = {
  render: () => (
    <SessionFrustrationErrorState message="Request failed with status 500" />
  ),
};
