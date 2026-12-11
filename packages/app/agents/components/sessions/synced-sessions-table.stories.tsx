import {
  SESSIONS_ARTIFACT_TAGS_FEATURE_FLAG_KEY,
  SESSIONS_COMMENT_COUNT_TAG_FEATURE_FLAG_KEY,
} from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { ArtifactTagAvailability, TagColor } from "@repo/api/src/types/tag";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import type { Meta, StoryObj } from "@storybook/react";
import { ExternalLinkIcon } from "lucide-react";
import {
  createAgentSessionListItemFixture,
  mixedAgentSessionListFixtures,
  populatedAgentSessionListFixtures,
} from "./session-list-fixtures";
import { SyncedSessionsTable } from "./synced-sessions-table";

const meta = {
  title: "Composites v1.0/Sessions/Synced Sessions Table",
  tags: ["deprecated"],
  component: SyncedSessionsTable,
  parameters: {
    layout: "padded",
  },
  args: {
    getSessionHref: (item) => `/sessions/${item.id}`,
    items: populatedAgentSessionListFixtures,
  },
} satisfies Meta<typeof SyncedSessionsTable>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Populated: Story = {};

export const MixedFallbacks: Story = {
  args: {
    items: mixedAgentSessionListFixtures,
  },
};

export const OrgMonitoringArtifactColumn: Story = {
  args: {
    extraColumnLabel: "Artifact",
    getSessionHref: (item) => `/acme/sessions/${item.id}`,
    renderExtraColumn: (item) => (
      <Button asChild size="sm" variant="ghost">
        <a href={`/acme/features/FEA-1515?session=${item.id}`}>
          View
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </Button>
    ),
  },
};

export const NonOrgMonitoringNoArtifactColumn: Story = {
  args: {
    getSessionHref: (item) => `/sessions/${item.id}`,
  },
};

export const AttentionStates: Story = {
  args: {
    extraColumnLabel: "State",
    renderExtraColumn: (item) => (
      <Badge variant={item.awaitingInputSince ? "warning" : "outline"}>
        {item.awaitingInputSince ? "Awaiting input" : "Synced"}
      </Badge>
    ),
  },
};

const syncStateStoryItems = [
  createAgentSessionListItemFixture({
    id: "uploading-session",
    name: "Uploading session",
    status: "active",
    cloudSyncState: AgentSessionCloudSyncState.Pending,
    transcriptDisposition: TranscriptDisposition.Syncing,
  }),
  createAgentSessionListItemFixture({
    id: "synced-session",
    name: "Synced session",
    status: "active",
    cloudSyncState: AgentSessionCloudSyncState.Synced,
  }),
];

export const SyncingStatusPill: Story = {
  render: () => (
    <SyncedSessionsTable
      getSessionHref={(item) => `/sessions/${item.id}`}
      items={syncStateStoryItems}
    />
  ),
};

const commentTagStoryItems = [
  createAgentSessionListItemFixture({
    id: "discussed-session",
    name: "Discussed session",
    commentCount: 3,
  }),
  createAgentSessionListItemFixture({
    id: "single-comment-session",
    name: "One comment session",
    commentCount: 1,
  }),
  createAgentSessionListItemFixture({
    id: "counted-zero-session",
    name: "Counted, no comments",
    commentCount: 0,
  }),
  createAgentSessionListItemFixture({
    id: "uncounted-session",
    name: "Never counted",
  }),
];

export const CommentCountTagFlagOn: Story = {
  args: { items: commentTagStoryItems },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};

const tagsColumnStoryItems = [
  createAgentSessionListItemFixture({
    id: "tagged-session",
    name: "Flaky retry on desktop sync",
    tagAvailability: ArtifactTagAvailability.Available,
    tagPermissions: { canApply: true, canRemove: true },
    tags: [
      { id: "tag-regression", name: "Regression", color: TagColor.Red },
      { id: "tag-needs-review", name: "Needs review", color: TagColor.Amber },
    ],
  }),
  createAgentSessionListItemFixture({
    id: "untagged-session",
    name: "Onboarding polish pass",
    tagAvailability: ArtifactTagAvailability.Available,
    tagPermissions: { canApply: true, canRemove: true },
    tags: [],
  }),
  createAgentSessionListItemFixture({
    id: "tag-relation-unloaded-session",
    name: "Legacy import cleanup",
    tagAvailability: ArtifactTagAvailability.Unavailable,
  }),
];

export const TagsColumn: Story = {
  args: { items: tagsColumnStoryItems, showTagsColumn: true },
  parameters: {
    appCore: { enabledFlags: [] },
  },
};
