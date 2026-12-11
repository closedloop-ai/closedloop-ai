import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SessionSyncStatusBadge } from "@repo/app/agents/components/sessions/session-sync-status-badge";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";

const SYNCING = createAgentSessionListItemFixture({
  id: "session-syncing",
  transcriptDisposition: TranscriptDisposition.Syncing,
});
const FAILED_TRANSIENT = createAgentSessionListItemFixture({
  id: "session-failed-transient",
  transcriptDisposition: TranscriptDisposition.FailedTransient,
});
const FAILED_PERMANENT = createAgentSessionListItemFixture({
  id: "session-failed-permanent",
  transcriptDisposition: TranscriptDisposition.FailedPermanent,
});
const UPLOAD_PAUSED = createAgentSessionListItemFixture({
  id: "session-upload-paused",
  transcriptDisposition: TranscriptDisposition.FailedTransient,
  transcriptDispositionReason: TranscriptSkipReason.EnvironmentUnavailable,
});
const STALE = createAgentSessionListItemFixture({
  id: "session-stale",
  transcriptDisposition: TranscriptDisposition.Stale,
});
const SYNCED = createAgentSessionListItemFixture({
  id: "session-synced",
  transcriptDisposition: TranscriptDisposition.Synced,
});

function Row({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-64 text-muted-foreground text-xs">{label}</span>
      {children}
    </div>
  );
}

const SessionSyncStatusBadgeGallery = () => (
  <div className="space-y-3">
    <Row label="syncing — carries the disclosure tooltip (hover)">
      <SessionSyncStatusBadge session={SYNCING} />
    </Row>
    <Row label="failedTransient — keeps its own chip, no tooltip">
      <SessionSyncStatusBadge session={FAILED_TRANSIENT} />
    </Row>
    <Row label={'failedPermanent — "Sync failed", danger tone'}>
      <SessionSyncStatusBadge session={FAILED_PERMANENT} />
    </Row>
    <Row
      label={
        'failedTransient + environmentUnavailable — "Upload paused", warning tone'
      }
    >
      <SessionSyncStatusBadge session={UPLOAD_PAUSED} />
    </Row>
    <Row label="stale — keeps its own chip, no tooltip">
      <SessionSyncStatusBadge session={STALE} />
    </Row>
    <Row label="synced — renders nothing (steady state)">
      <SessionSyncStatusBadge session={SYNCED} />
    </Row>
  </div>
);

const meta = {
  title: "Composites v1.0/Sessions/Session Sync Status Badge",
  component: SessionSyncStatusBadgeGallery,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
} satisfies Meta<typeof SessionSyncStatusBadgeGallery>;

export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
