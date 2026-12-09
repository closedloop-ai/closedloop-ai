import { AgentSessionShellView } from "@repo/app/agents/components/detail/agent-session-shell-view";
import {
  resolveSessionShareAudienceState,
  SessionShareAudienceIndicator,
  SessionShareAudienceState,
} from "@repo/app/agents/components/sessions/session-share-audience-indicator";
import {
  FICTIONAL_SHARE_SESSION,
  PLACEHOLDER_SHARE_AUDIENCE_COPY,
  PLACEHOLDER_SHARE_ENTRY_POINT_COPY,
  PLACEHOLDER_SHARE_ENTRY_POINT_COPY_WITHOUT_NOTES,
  PLACEHOLDER_SHARE_PREVIEW,
  PLACEHOLDER_UPLOAD_STATE_LABEL,
} from "@repo/app/agents/components/sessions/session-share-detail-story-fixtures";
import {
  resolveSessionShareAvailability,
  SessionShareAvailability,
  SessionShareEntryPoint,
} from "@repo/app/agents/components/sessions/session-share-entry-point";
import { SessionSyncStatusBadge } from "@repo/app/agents/components/sessions/session-sync-status-badge";
import type { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";

const meta = {
  title: "Composites/Artifacts/Sessions/Session Share Entry Point",
  tags: ["experimental"],
  component: SessionShareEntryPoint,
  parameters: { layout: "padded" },
  args: {
    availability: SessionShareAvailability.Available,
    copy: PLACEHOLDER_SHARE_ENTRY_POINT_COPY,
    previewItems: PLACEHOLDER_SHARE_PREVIEW,
    onConfirm: fn(),
    onCancel: fn(),
  },
  argTypes: {
    availability: {
      control: "select",
      options: ["available", "already-shared", "policy-uploads"],
      description:
        "Whether the session can be shared: only `available` draws the trigger.",
    },
    copy: {
      control: false,
      description:
        "Every string, supplied by the host. A reason with no note is hidden.",
    },
    previewItems: {
      control: false,
      description: "The rows of data that will upload, shown on the sheet.",
    },
    onConfirm: {
      control: false,
      description: "The review was confirmed, with the chosen audience.",
    },
    onCancel: {
      control: false,
      description: "The review ended without sharing.",
    },
  },
} satisfies Meta<typeof SessionShareEntryPoint>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

const TRIGGER_NAME = PLACEHOLDER_SHARE_ENTRY_POINT_COPY.triggerLabel;

export const Default: Story = {};

export const OpensShareReview: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: TRIGGER_NAME })
    );
    await expect(
      await screen.findByTestId("session-share-review-sheet")
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", {
        name: PLACEHOLDER_SHARE_ENTRY_POINT_COPY.sheet.confirmLabel,
      })
    );
    await expect(args.onConfirm).toHaveBeenCalledTimes(1);
  },
};

export const AlreadySharedExplained: Story = {
  args: { availability: SessionShareAvailability.AlreadyShared },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: TRIGGER_NAME })
    ).not.toBeInTheDocument();
    await expect(
      canvas.getByTestId("session-share-entry-point-note")
    ).toBeVisible();
  },
};

export const PolicyUploadsExplained: Story = {
  args: { availability: SessionShareAvailability.PolicyUploads },
};

export const AlreadySharedHidden: Story = {
  args: {
    availability: SessionShareAvailability.AlreadyShared,
    copy: PLACEHOLDER_SHARE_ENTRY_POINT_COPY_WITHOUT_NOTES,
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByTestId("session-share-entry-point")
    ).not.toBeInTheDocument();
    await expect(
      within(canvasElement).queryByTestId("session-share-entry-point-note")
    ).not.toBeInTheDocument();
  },
};

function SessionDetailShareDemo() {
  const [uploadState, setUploadState] = useState<
    typeof SessionUploadState.LocalOnly | typeof SessionUploadState.Uploading
  >(SessionUploadState.LocalOnly);
  const [audience, setAudience] = useState<ShareAudience | null>(null);
  const availability = resolveSessionShareAvailability({
    policyUploadsSession: false,
    uploadState,
  });
  return (
    <div className="flex h-screen min-h-0 flex-col bg-background">
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={FICTIONAL_SHARE_SESSION}
        titleActions={
          <>
            <SessionSyncStatusBadge
              label={PLACEHOLDER_UPLOAD_STATE_LABEL[uploadState]}
              uploadState={uploadState}
            />
            {uploadState === SessionUploadState.LocalOnly ? null : (
              <SessionShareAudienceIndicator
                audience={resolveSessionShareAudienceState(audience)}
                copy={PLACEHOLDER_SHARE_AUDIENCE_COPY}
              />
            )}
            <SessionShareEntryPoint
              availability={availability}
              copy={PLACEHOLDER_SHARE_ENTRY_POINT_COPY}
              onConfirm={(chosen) => {
                setAudience(chosen);
                setUploadState(SessionUploadState.Uploading);
              }}
              previewItems={PLACEHOLDER_SHARE_PREVIEW}
            />
          </>
        }
      />
    </div>
  );
}

export const InSessionDetail: Story = {
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
  render: () => <SessionDetailShareDemo />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: TRIGGER_NAME })
    );
    await userEvent.click(
      await screen.findByRole("radio", {
        name: PLACEHOLDER_SHARE_ENTRY_POINT_COPY.sheet.audienceLabel[
          SessionShareAudienceState.Organization
        ],
      })
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: PLACEHOLDER_SHARE_ENTRY_POINT_COPY.sheet.confirmLabel,
      })
    );
    await waitFor(() =>
      expect(canvas.getByTestId("session-share-audience")).toHaveAttribute(
        "data-audience",
        SessionShareAudienceState.Organization
      )
    );
    await expect(
      canvas.getByTestId("session-share-entry-point-note")
    ).toHaveAttribute(
      "data-availability",
      SessionShareAvailability.AlreadyShared
    );
  },
};

export const DefaultDark: Story = { ...Default, ...DARK };

export const InSessionDetailDark: Story = {
  ...InSessionDetail,
  ...DARK,
  play: undefined,
};
