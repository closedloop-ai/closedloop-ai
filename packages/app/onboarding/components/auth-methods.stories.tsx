import type { Meta, StoryObj } from "@storybook/react";
import { AuthMethods } from "./auth-methods";

const meta: Meta<typeof AuthMethods> = {
  args: {
    onSelect: () => {},
  },
  component: AuthMethods,
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-sm py-8">
        <Story />
      </div>
    ),
  ],
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Auth Methods",
};

export default meta;

type Story = StoryObj<typeof AuthMethods>;

export const AllThreeMethods: Story = {
  args: {
    emailCtaLabel: "Create account with email",
  },
};

export const GitHubPending: Story = {
  args: {
    emailCtaLabel: "Create account with email",
    pendingMethod: "github",
  },
};

export const GooglePending: Story = {
  args: {
    emailCtaLabel: "Create account with email",
    pendingMethod: "google",
  },
};

export const EmailPending: Story = {
  args: {
    emailCtaLabel: "Create account with email",
    pendingMethod: "email",
  },
};
