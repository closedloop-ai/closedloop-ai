import type { Meta, StoryObj } from "@storybook/react";
import { MultiEmailInviteField } from "./multi-email-invite-field";

const meta: Meta<typeof MultiEmailInviteField> = {
  component: MultiEmailInviteField,
  parameters: { layout: "centered" },
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Organizations/Multi Email Invite Field",
};

export default meta;

type Story = StoryObj<typeof MultiEmailInviteField>;

export const Empty: Story = {
  args: { onSubmit: () => undefined },
};

export const Pending: Story = {
  args: { onSubmit: () => undefined, pending: true },
};

export const SubmissionFailed: Story = {
  args: {
    onSubmit: () => undefined,
    submissionError: "We couldn't reach the invitation service. Try again.",
  },
};

export const TwoOnOnePage: Story = {
  render: () => (
    <div className="flex w-[32rem] flex-col gap-8">
      <MultiEmailInviteField onSubmit={() => undefined} />
      <MultiEmailInviteField onSubmit={() => undefined} />
    </div>
  ),
};
