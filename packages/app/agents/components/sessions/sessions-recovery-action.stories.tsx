import type { Meta, StoryObj } from "@storybook/react";
import { SessionsRecoveryAction } from "./sessions-recovery-action";

const meta = {
  title: "Composites v1.0/Sessions/Sessions Recovery Action",
  component: SessionsRecoveryAction,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  args: {
    href: "/sessions",
    onClearFilters: () => undefined,
  },
} satisfies Meta<typeof SessionsRecoveryAction>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const DesktopHref: Story = {
  args: { href: "/sessions?reset=1" },
};
