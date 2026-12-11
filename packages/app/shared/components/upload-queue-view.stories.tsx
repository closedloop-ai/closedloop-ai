import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { UploadQueueView } from "./upload-queue-view";
import { UPLOADS_STATE, UploadsPauseControl } from "./uploads-pause-control";

const PLACEHOLDER = {
  heading: "Placeholder: upload queue heading",
  queuedLabel: "Placeholder: queued label",
  inFlightLabel: "Placeholder: in-flight label",
  failedLabel: "Placeholder: failed label",
  emptyText: "Placeholder: empty queue text",
  unmeasuredText: "Placeholder: unmeasured queue text",
  sectionHeading: "Placeholder: data settings section heading",
  pauseHeading: "Placeholder: pause control heading",
  uploadingSummary: "Placeholder: uploading summary",
  pauseLabel: "Placeholder: pause label",
} as const;

const COPY = {
  heading: PLACEHOLDER.heading,
  queuedLabel: PLACEHOLDER.queuedLabel,
  inFlightLabel: PLACEHOLDER.inFlightLabel,
  failedLabel: PLACEHOLDER.failedLabel,
  emptyText: PLACEHOLDER.emptyText,
  unmeasuredText: PLACEHOLDER.unmeasuredText,
};

const meta = {
  title: "Composites/Shared/Data Controls/Upload Queue View",
  tags: ["experimental"],
  component: UploadQueueView,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
  args: {
    counts: { queued: 42, inFlight: 3, failed: 1 },
    copy: COPY,
  },
  argTypes: {
    counts: {
      control: "object",
      description:
        "Queued, in flight and failed. Null while the lane has not measured its queues.",
    },
    copy: {
      control: "object",
      description: "Every visible string, one per slot, from the host.",
    },
    className: { control: false, description: "Layout only." },
  },
} satisfies Meta<typeof UploadQueueView>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: PLACEHOLDER.heading });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  },
};

export const Empty: Story = {
  args: { counts: { queued: 0, inFlight: 0, failed: 0 } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(PLACEHOLDER.emptyText)).toBeVisible();
    await expect(canvas.queryByRole("list")).toBeNull();
  },
};

export const EmptyDark: Story = { ...Empty, ...DARK, play: undefined };

export const FailedOnly: Story = {
  args: { counts: { queued: 0, inFlight: 0, failed: 2 } },
};

export const Unmeasured: Story = {
  args: { counts: null },
};

export const LargeBacklog: Story = {
  args: { counts: { queued: 12_455, inFlight: 25, failed: 0 } },
};

export const InDataSettings: Story = {
  render: (args) => (
    <div className="space-y-4 rounded-lg border p-4">
      <p className="font-semibold text-base">{PLACEHOLDER.sectionHeading}</p>
      <UploadsPauseControl
        className="border-b pb-4"
        heading={PLACEHOLDER.pauseHeading}
        onPause={() => undefined}
        pauseLabel={PLACEHOLDER.pauseLabel}
        state={UPLOADS_STATE.UPLOADING}
        summary={PLACEHOLDER.uploadingSummary}
      />
      <UploadQueueView {...args} />
    </div>
  ),
};

export const DefaultDark: Story = { ...Default, ...DARK, play: undefined };

export const FailedOnlyDark: Story = { ...FailedOnly, ...DARK };
