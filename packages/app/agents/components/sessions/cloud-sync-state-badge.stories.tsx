import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import type { Meta, StoryObj } from "@storybook/react";
import { CloudSyncStateBadge } from "./cloud-sync-state-badge";

const meta = {
  title: "Composites v1.0/Sessions/Cloud Sync State Badge",
  component: CloudSyncStateBadge,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "centered" },
  args: {
    cloudSyncState: AgentSessionCloudSyncState.Pending,
  },
} satisfies Meta<typeof CloudSyncStateBadge>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PendingLocalOnly: Story = {};

export const PendingTranscriptSyncing: Story = {
  args: { transcriptDisposition: TranscriptDisposition.Syncing },
};

export const PendingTranscriptFailed: Story = {
  args: { transcriptDisposition: TranscriptDisposition.FailedTransient },
};

export const PendingTranscriptPaused: Story = {
  args: {
    transcriptDisposition: TranscriptDisposition.FailedTransient,
    transcriptDispositionReason: TranscriptSkipReason.EnvironmentUnavailable,
  },
};

export const PendingSettledTranscript: Story = {
  args: { transcriptDisposition: TranscriptDisposition.Synced },
};

export const Synced: Story = {
  args: { cloudSyncState: AgentSessionCloudSyncState.Synced },
};

export const Absent: Story = {
  args: { cloudSyncState: undefined },
};
