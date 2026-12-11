import {
  AgentStatusBadge,
  HarnessBadge,
  SessionStatusBadge,
} from "@repo/app/agents/components/session-status-badges";
import {
  SESSION_STATUS_SYNC_BADGE_TEST_ID,
  SessionSyncPresentation,
} from "@repo/app/agents/lib/session-sync-presentation";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";

const SYNC_PRESENTATION_CAPTIONS = [
  {
    caption: "Syncing, pulsing ring",
    presentation: SessionSyncPresentation.Syncing,
  },
  { caption: "Not uploading, no mark", presentation: undefined },
] as const;

const SessionStatusBadgesGallery = () => (
  <TooltipProvider>
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <SessionStatusBadge status="active" />
        <SessionStatusBadge status="inactive" />
        <SessionStatusBadge status="error" />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        {SYNC_PRESENTATION_CAPTIONS.map(({ caption, presentation }) => (
          <div className="flex flex-col gap-1.5" key={caption}>
            <SessionStatusBadge
              status="active"
              syncPresentation={presentation}
            />
            <span className="text-muted-foreground text-xs">{caption}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <SessionStatusBadge status="completed" />
        <SessionStatusBadge status="abandoned" />
      </div>
      <div className="flex flex-wrap gap-2">
        <AgentStatusBadge status="working" />
        <AgentStatusBadge status="waiting" />
        <AgentStatusBadge status="completed" />
        <AgentStatusBadge status="error" />
        <AgentStatusBadge status="idle" />
        <AgentStatusBadge status="planning" />
      </div>
      <div className="flex flex-wrap gap-2">
        <HarnessBadge harness="claude" />
        <HarnessBadge harness="codex" />
        <HarnessBadge harness="cursor" />
        <HarnessBadge harness="copilot" />
        <HarnessBadge harness="opencode" />
      </div>
      <div className="flex flex-wrap gap-2">
        <ToneBadge label="Security" tone="danger" />
      </div>
    </div>
  </TooltipProvider>
);

const meta = {
  title: "Composites v1.0/Agents/General/Session Status Badges",
  component: SessionStatusBadgesGallery,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof SessionStatusBadgesGallery>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(
      canvas.getByTestId(SESSION_STATUS_SYNC_BADGE_TEST_ID)
    );
    const tooltip = await within(canvasElement.ownerDocument.body).findByRole(
      "tooltip"
    );
    await expect(tooltip).toHaveTextContent(
      "This session is in the cloud, but its transcript is still uploading. It syncs automatically."
    );
  },
};
