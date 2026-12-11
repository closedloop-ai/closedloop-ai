import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { UPLOADS_STATE } from "./uploads-pause-control";
import { UploadsPauseControlFixtureHost } from "./uploads-pause-control-fixtures";

const PLACEHOLDER = {
  heading: "Placeholder: pause control heading",
  uploadingSummary: "Placeholder: uploading summary",
  pausedSummary: "Placeholder: paused summary",
  pauseLabel: "Placeholder: pause label",
  resumeLabel: "Placeholder: resume label",
  pausedLabel: "Placeholder: paused label",
  finishingUploadDetail: "Placeholder: finishing upload detail",
  sectionHeading: "Placeholder: data settings section heading",
  levelHeading: "Placeholder: sync level heading",
  levelValue: "Placeholder: selected level",
} as const;

const meta = {
  title: "Composites/Shared/Data Controls/Uploads Pause Control",
  tags: ["experimental"],
  component: UploadsPauseControlFixtureHost,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
  args: {
    state: UPLOADS_STATE.UPLOADING,
    heading: PLACEHOLDER.heading,
    uploadingSummary: PLACEHOLDER.uploadingSummary,
    pausedSummary: PLACEHOLDER.pausedSummary,
    pauseLabel: PLACEHOLDER.pauseLabel,
    resumeLabel: PLACEHOLDER.resumeLabel,
    pausedLabel: PLACEHOLDER.pausedLabel,
    onPause: fn(),
    onResume: fn(),
  },
  argTypes: {
    state: {
      control: "inline-radio",
      options: Object.values(UPLOADS_STATE),
      description: "Uploading or paused. There is no pausing state.",
    },
    heading: { control: "text", description: "The control's heading." },
    uploadingSummary: {
      control: "text",
      description: "Uploading only: the summary line.",
    },
    pausedSummary: {
      control: "text",
      description: "Paused only: the summary line.",
    },
    pauseLabel: {
      control: "text",
      description: "Uploading only: the pause button's text.",
    },
    resumeLabel: {
      control: "text",
      description: "Paused only: the resume button's text.",
    },
    pausedLabel: {
      control: "text",
      description: "Paused only: the paused badge's text.",
    },
    finishingUploadDetail: {
      control: "text",
      description:
        "Paused only: set while the host reports an upload started before the pause is still finishing.",
    },
    onPause: { control: false, description: "See the Actions panel." },
    onResume: { control: false, description: "See the Actions panel." },
  },
} satisfies Meta<typeof UploadsPauseControlFixtureHost>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: PLACEHOLDER.pauseLabel })
    );
    await expect(args.onPause).toHaveBeenCalledTimes(1);
    await expect(
      canvas.getByRole("status", { name: PLACEHOLDER.pausedLabel })
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: PLACEHOLDER.resumeLabel })
    );
    await expect(args.onResume).toHaveBeenCalledTimes(1);
  },
};

export const Paused: Story = {
  args: { state: UPLOADS_STATE.PAUSED },
};

export const PausedFinishingUpload: Story = {
  args: {
    state: UPLOADS_STATE.PAUSED,
    finishingUploadDetail: PLACEHOLDER.finishingUploadDetail,
  },
};

export const InDataSettings: Story = {
  args: { state: UPLOADS_STATE.PAUSED },
  render: (args) => (
    <div className="space-y-4 rounded-lg border p-4">
      <p className="font-semibold text-base">{PLACEHOLDER.sectionHeading}</p>
      <div className="space-y-1 border-b pb-4">
        <p className="font-medium text-sm">{PLACEHOLDER.levelHeading}</p>
        <p className="text-muted-foreground text-sm">
          {PLACEHOLDER.levelValue}
        </p>
      </div>
      <UploadsPauseControlFixtureHost {...args} />
    </div>
  ),
};

export const DefaultDark: Story = { ...Default, ...DARK, play: undefined };

export const PausedDark: Story = { ...Paused, ...DARK };

export const PausedFinishingUploadDark: Story = {
  ...PausedFinishingUpload,
  ...DARK,
};
