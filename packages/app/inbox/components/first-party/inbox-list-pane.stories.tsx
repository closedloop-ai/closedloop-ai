import { ArtifactType } from "@repo/api/src/types/artifact";
import { NotificationType } from "@repo/api/src/types/notification";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import { INBOX_COPY } from "../../lib/inbox-copy";
import type { InboxRowViewModel } from "../../lib/inbox-row-view-model";
import { InboxListPane } from "./inbox-list-pane";
import { InboxListStatus } from "./inbox-read-status";

const waiting: InboxRowViewModel = {
  id: "row-waiting",
  noLongerAccessible: false,
  type: NotificationType.ThreadReply,
  reasonLabel: INBOX_COPY.reasons[NotificationType.ThreadReply],
  actorName: "Pascoe Birchall",
  artifactTitle: "Artifact interaction principles",
  artifactSlug: "DOC-184",
  replyCount: 2,
  threadResolved: false,
  projectName: "Unified artifacts",
  snippet: "The version-safe text identity should cover this case.",
  unread: true,
  readThroughAt: null,
  archived: false,
  bookmarked: false,
  createdAt: "2026-11-23T09:00:00.000Z",
  lastActivityAt: "2026-11-23T09:00:00.000Z",
  artifactId: "artifact-doc-184",
  artifactType: ArtifactType.Document,
  projectRoute: null,
  threadId: "01a1eb35-1451-74e6-bd7c-fab7f1bb9a87",
};

const resolved: InboxRowViewModel = {
  ...waiting,
  id: "row-resolved",
  type: NotificationType.SubscribedArtifactComment,
  reasonLabel: INBOX_COPY.reasons[NotificationType.SubscribedArtifactComment],
  actorName: "tamsinb",
  artifactTitle: "fix/iss-14441-remove-session-groups",
  artifactSlug: "BR-10050",
  replyCount: 0,
  threadResolved: true,
  projectName: null,
  snippet: "Consider extracting this into a shared helper.",
  artifactId: "artifact-br-10050",
  artifactType: ArtifactType.Branch,
  projectRoute: null,
  threadId: "01a1eb35-1451-74e6-bd7c-fab7f1bb9a88",
};

// Preview: inbox-nav is off in production
const meta = {
  title: "Composites/Inbox/Inbox/Inbox List Pane",
  component: InboxListPane,
  tags: ["preview"],
  // No controls: the rows are fixtures; each story is one list state.
  args: {
    status: InboxListStatus.Ready,
    rows: [waiting],
    copy: INBOX_COPY,
    filtered: false,
    selectedId: null,
    hasMore: false,
    fetchingMore: false,
    onFetchMore: fn(),
    onClearFilters: fn(),
    onSelect: fn(),
    onArchive: fn(),
    onResolve: fn(),
    onMarkUnread: fn(),
    onBookmark: fn(),
  },
  parameters: { layout: "padded" },
} satisfies Meta<typeof InboxListPane>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = {
  args: { status: InboxListStatus.Loading, rows: [] },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("status", {
        name: INBOX_COPY.states.loadingTitle,
      })
    ).toBeInTheDocument();
  },
};

export const ResolvedThread: Story = {
  name: "Resolved Thread",
  args: { rows: [waiting, { ...resolved, unread: true }] },
  play: async ({ canvasElement }) => {
    const [, resolvedRow] = within(canvasElement).getAllByRole("article");
    await expect(resolvedRow).toHaveAttribute("data-resolved", "true");
    await expect(
      within(resolvedRow).getByText(INBOX_COPY.actions.resolvedTag)
    ).toBeInTheDocument();
  },
};
