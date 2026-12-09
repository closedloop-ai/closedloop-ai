import { AgentSessionShellView } from "@repo/app/agents/components/detail/agent-session-shell-view";
import {
  SessionShareAudienceIndicator,
  SessionShareAudienceState,
} from "@repo/app/agents/components/sessions/session-share-audience-indicator";
import {
  FICTIONAL_SHARE_SESSION,
  PLACEHOLDER_SHARE_AUDIENCE_COPY,
  PLACEHOLDER_UPLOAD_STATE_LABEL,
} from "@repo/app/agents/components/sessions/session-share-detail-story-fixtures";
import { SessionSyncStatusBadge } from "@repo/app/agents/components/sessions/session-sync-status-badge";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const meta = {
  title: "Composites/Artifacts/Sessions/Session Share Audience Indicator",
  tags: ["experimental"],
  component: SessionShareAudienceIndicator,
  parameters: { layout: "padded" },
  args: {
    audience: SessionShareAudienceState.OnlyMe,
    copy: PLACEHOLDER_SHARE_AUDIENCE_COPY,
  },
  argTypes: {
    audience: {
      control: "select",
      options: ["only-me", "organization", "unknown"],
      description:
        "Who the shared session is visible to; `unknown` when it was not reported.",
    },
    copy: {
      control: false,
      description: "Every string, supplied by the host.",
    },
  },
} satisfies Meta<typeof SessionShareAudienceIndicator>;

export default meta;

type Story = StoryObj<typeof meta>;

const DARK = { globals: { theme: "dark" } } as const;

export const OnlyMe: Story = {};

export const Organization: Story = {
  args: { audience: SessionShareAudienceState.Organization },
};

export const Unknown: Story = {
  args: { audience: SessionShareAudienceState.Unknown },
  play: async ({ canvasElement }) => {
    const indicator = within(canvasElement).getByTestId(
      "session-share-audience"
    );
    await expect(indicator).toHaveTextContent(
      PLACEHOLDER_SHARE_AUDIENCE_COPY.audienceLabel[
        SessionShareAudienceState.Unknown
      ]
    );
    await expect(indicator).not.toHaveTextContent(
      PLACEHOLDER_SHARE_AUDIENCE_COPY.audienceLabel[
        SessionShareAudienceState.OnlyMe
      ]
    );
  },
};

export const InSessionDetail: Story = {
  args: { audience: SessionShareAudienceState.Organization },
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <div className="flex h-screen min-h-0 flex-col bg-background">
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={FICTIONAL_SHARE_SESSION}
        titleActions={
          <>
            <SessionSyncStatusBadge
              label={PLACEHOLDER_UPLOAD_STATE_LABEL[SessionUploadState.Shared]}
              uploadState={SessionUploadState.Shared}
            />
            <SessionShareAudienceIndicator {...args} />
          </>
        }
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const header = within(canvasElement)
      .getByRole("heading", { level: 1 })
      .closest("header");
    await expect(header).toContainElement(
      within(canvasElement).getByTestId("session-share-audience")
    );
  },
};

export const UnknownDark: Story = { ...Unknown, ...DARK };

export const InSessionDetailDark: Story = {
  ...InSessionDetail,
  ...DARK,
  play: undefined,
};
