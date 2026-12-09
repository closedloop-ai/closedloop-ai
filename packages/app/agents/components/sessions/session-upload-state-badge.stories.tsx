import { TRANSCRIPT_RETRY_LABEL } from "@repo/app/agents/components/detail/session-transcript-panel";
import {
  SessionSyncStatusBadge,
  type SessionUploadStateBadgeProps,
} from "@repo/app/agents/components/sessions/session-sync-status-badge";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";

const STORY_LABEL: Record<SessionUploadState, string> = {
  [SessionUploadState.LocalOnly]: "Placeholder: local-only label",
  [SessionUploadState.Uploading]: "Placeholder: uploading label",
  [SessionUploadState.Shared]: "Placeholder: shared label",
  [SessionUploadState.Failed]: "Placeholder: failed label",
};
const STORY_RETRY_LABEL = TRANSCRIPT_RETRY_LABEL;

type UploadStateStoryProps = {
  uploadState: SessionUploadState;
  label: string;
  retryLabel: string;
  isRetrying: boolean;
  onRetry: () => void;
};

function toBadgeProps({
  uploadState,
  label,
  retryLabel,
  isRetrying,
  onRetry,
}: UploadStateStoryProps): SessionUploadStateBadgeProps {
  return uploadState === SessionUploadState.Failed
    ? { uploadState, label, retryLabel, isRetrying, onRetry }
    : { uploadState, label };
}

function UploadStateStory(props: UploadStateStoryProps) {
  return <SessionSyncStatusBadge {...toBadgeProps(props)} />;
}

const meta = {
  title: "Composites/Artifacts/Sessions/Session Upload State Badge",
  tags: ["experimental"],
  component: UploadStateStory,
  parameters: { layout: "padded" },
  args: {
    uploadState: SessionUploadState.LocalOnly,
    label: STORY_LABEL[SessionUploadState.LocalOnly],
    retryLabel: STORY_RETRY_LABEL,
    isRetrying: false,
    onRetry: fn(),
  },
  argTypes: {
    uploadState: {
      control: "select",
      options: Object.values(SessionUploadState),
      description: "Which of the four upload states to show.",
    },
    label: {
      control: "text",
      description: "The state's visible text. Supplied by the host.",
    },
    retryLabel: {
      control: "text",
      description: "Failed only: the retry control's text.",
    },
    isRetrying: {
      control: "boolean",
      description: "Failed only: disables retry while one is in flight.",
    },
    onRetry: {
      control: false,
      description: "Failed only: the retry handler (see the Actions panel).",
    },
  },
} satisfies Meta<typeof UploadStateStory>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(STORY_LABEL[SessionUploadState.LocalOnly])
    ).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const Uploading: Story = {
  args: {
    uploadState: SessionUploadState.Uploading,
    label: STORY_LABEL[SessionUploadState.Uploading],
  },
};

export const Shared: Story = {
  args: {
    uploadState: SessionUploadState.Shared,
    label: STORY_LABEL[SessionUploadState.Shared],
  },
};

export const Failed: Story = {
  args: {
    uploadState: SessionUploadState.Failed,
    label: STORY_LABEL[SessionUploadState.Failed],
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: STORY_RETRY_LABEL })
    );
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
  },
};

export const FailedRetrying: Story = {
  args: { ...Failed.args, isRetrying: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: STORY_RETRY_LABEL })
    ).toBeDisabled();
  },
};

export const AllStates: Story = {
  render: (args) => (
    <div className="flex flex-col items-start gap-3">
      {Object.values(SessionUploadState).map((uploadState) => (
        <UploadStateStory
          {...args}
          key={uploadState}
          label={STORY_LABEL[uploadState]}
          uploadState={uploadState}
        />
      ))}
    </div>
  ),
};

export const DefaultDark: Story = { ...Default, ...DARK };

export const UploadingDark: Story = { ...Uploading, ...DARK };

export const FailedDark: Story = { ...Failed, ...DARK, play: undefined };
