import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { InlineEditFeedback } from "@repo/design-system/components/ui/inline-edit-feedback";
import { Input } from "@repo/design-system/components/ui/input";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const FEEDBACK_ID = "inline-edit-feedback-story";

const meta = {
  title: "Primitives/Feedback & Status/Inline Edit Feedback",
  component: InlineEditFeedback,
  tags: ["stable", "autodocs"],
  parameters: { layout: "centered" },
  argTypes: {
    message: { control: "text" },
    alignEnd: { control: "boolean" },
    truncate: { control: "boolean" },
    id: { control: false },
    className: { control: false },
  },
  args: {
    message: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    alignEnd: false,
    truncate: false,
  },
} satisfies Meta<typeof InlineEditFeedback>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <div className="w-64">
      <InlineEditFeedback {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const alert = within(canvasElement).getByRole("alert");
    await expect(alert).toHaveTextContent(INLINE_EDIT_SAVE_ERROR_MESSAGE);
    await expect(alert).not.toHaveAttribute("title");
  },
};

export const DescribedField: Story = {
  render: (args) => <DescribedFieldDemo {...args} />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", {
      name: "Estimate",
    });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(
      INLINE_EDIT_SAVE_ERROR_MESSAGE
    );
  },
};

export const Truncated: Story = {
  args: { truncate: true },
  render: (args) => (
    <div className="w-32">
      <InlineEditFeedback {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const alert = within(canvasElement).getByRole("alert", {
      name: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    });
    await expect(alert).toHaveAttribute(
      "title",
      INLINE_EDIT_SAVE_ERROR_MESSAGE
    );
  },
};

export const AlignedEnd: Story = {
  args: { alignEnd: true, truncate: true },
  render: (args) => <DescribedFieldDemo {...args} alignEnd />,
};

export const Dark: Story = {
  globals: { theme: "dark" },
  render: (args) => <DescribedFieldDemo {...args} />,
};

function DescribedFieldDemo({
  alignEnd,
  message,
  truncate,
}: Readonly<{ alignEnd?: boolean; message: string; truncate?: boolean }>) {
  return (
    <div className="flex w-48 flex-col">
      <Input
        aria-describedby={FEEDBACK_ID}
        aria-invalid
        aria-label="Estimate"
        className={alignEnd ? "h-7 text-right" : "h-7"}
        defaultValue="12"
      />
      <InlineEditFeedback
        alignEnd={alignEnd}
        id={FEEDBACK_ID}
        message={message}
        truncate={truncate}
      />
    </div>
  );
}
