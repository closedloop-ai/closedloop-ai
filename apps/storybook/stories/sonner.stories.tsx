import { Toaster } from "@repo/design-system/components/ui/sonner";
import type { Meta, StoryObj } from "@storybook/react";
import { toast } from "sonner";
import { action } from "storybook/actions";

const EVENT_TIMESTAMP = new Date(Date.UTC(2025, 5, 11, 15, 30));
const EVENT_TIMESTAMP_LABEL = EVENT_TIMESTAMP.toLocaleString("en-US", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "UTC",
});

const meta: Meta<typeof Toaster> = {
  title: "Primitives v1.0/Feedback & Status/Sonner",
  component: Toaster,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    position: {
      control: { type: "select" },
      options: [
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
        "top-center",
        "bottom-center",
      ],
    },
  },
  args: {
    position: "bottom-right",
  },
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof Toaster>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: (args) => (
    <div className="flex min-h-96 items-center justify-center space-x-2">
      <button
        onClick={() =>
          toast("Event has been created", {
            description: EVENT_TIMESTAMP_LABEL,
            action: {
              label: "Undo",
              onClick: action("Undo clicked"),
            },
          })
        }
        type="button"
      >
        Show Toast
      </button>
      <Toaster {...args} />
    </div>
  ),
};
