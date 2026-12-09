import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  TraceCommentKind,
} from "@repo/api/src/types/comment";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import type { TraceCommentItem } from "@repo/app/shared/components/session-trace/trace-comments";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { userKeys } from "../../../users/hooks/use-users";
import { TraceCommentsRail } from "./trace-comments-rail";

const detailShellDecorator: Decorator = (Story) => (
  <div className="sd3 h-96 bg-background">
    <div className="sd3-main" />
    <Story />
  </div>
);

const OLDER_ID = "comment-older";
const OLDER_ROW = 3;
const OLDER_BODY = "The retry path never clears the dead-letter marker.";
const THREADED_ROW = 12;
const THREADED_BODY = "This tally does not reconcile with the table below it.";

const STORY_USERS: User[] = [
  makeUser({
    email: "ada@example.com",
    firstName: "Ada",
    id: "user-1",
    lastName: "Lovelace",
  }),
  makeUser({
    email: "grace@example.com",
    firstName: "Grace",
    id: "user-2",
    lastName: "Hopper",
  }),
];

const RESOLVED_USERS_PARAMETERS = {
  appCore: { queryData: [[userKeys.organizationUsers(), STORY_USERS]] },
};

const NO_USERS_PARAMETERS = {
  appCore: { queryData: [[userKeys.organizationUsers(), []]] },
};

const meta = {
  title: "Composites v1.0/Agents/Detail/Trace Comments Rail",
  component: TraceCommentsRail,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  decorators: [detailShellDecorator],
  args: {
    activeRow: null,
    comments: [],
    onCollapse: fn(),
    onDelete: fn(),
    onJump: fn(),
    onReply: fn(),
    onUpdate: fn(),
    onWidthChange: fn(),
    traceIdentity: "session-detail-1",
    width: 360,
  },
} satisfies Meta<typeof TraceCommentsRail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Populated: Story = {
  args: { comments: [threadedComment(), olderComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("2")).toBeInTheDocument();
    const chips = canvas.getAllByTestId("trace-mention-chips");
    await expect(chips[0]).toHaveTextContent("Ada Lovelace");
    await expect(canvas.queryByText("Unknown user")).not.toBeInTheDocument();
  },
};

export const EmptyGenuineZero: Story = {
  args: { comments: [] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No trace comments yet")).toBeInTheDocument();
    await expect(
      canvas.getByText("Select trace text to anchor the next comment.")
    ).toBeInTheDocument();
  },
};

export const MentionsUnresolvable: Story = {
  args: { comments: [threadedComment(), olderComment()] },
  parameters: NO_USERS_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("Unknown user")).toHaveLength(2);
  },
};

export const CommentsHeading: Story = {
  args: { comments: [olderComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Comments"
    );
  },
};

export const SortOldestFirst: Story = {
  args: { comments: [olderComment(), threadedComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(renderedBodies(canvasElement)[0]).toBe(THREADED_BODY);

    await userEvent.click(
      canvas.getByRole("button", { name: "Sort comments (newest first)" })
    );

    await expect(renderedBodies(canvasElement)[0]).toBe(OLDER_BODY);
    await expect(
      canvas.getByRole("button", { name: "Sort comments (oldest first)" })
    ).toHaveAttribute("aria-pressed", "true");
  },
};

export const LongBodies: Story = {
  args: { comments: [longComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
};

export const ReadOnlyViewer: Story = {
  args: {
    comments: [{ ...olderComment(), canDelete: false, canEdit: false }],
  },
  parameters: RESOLVED_USERS_PARAMETERS,
  render: (args) => (
    <TraceCommentsRail
      activeRow={args.activeRow}
      comments={args.comments}
      onCollapse={args.onCollapse}
      onJump={args.onJump}
      onWidthChange={args.onWidthChange}
      traceIdentity={args.traceIdentity}
      width={args.width}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: "Edit trace note" })
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Delete trace note" })
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Reply to trace note" })
    ).not.toBeInTheDocument();
  },
};

export const ActiveAnchor: Story = {
  args: { activeRow: OLDER_ROW, comments: [olderComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText(OLDER_BODY));
    await expect(args.onJump).toHaveBeenCalledWith(
      OLDER_ROW,
      true,
      olderComment().anchor
    );
  },
};

export const DeleteOwnedComment: Story = {
  args: { comments: [olderComment()] },
  parameters: RESOLVED_USERS_PARAMETERS,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Delete trace note" })
    );
    await expect(args.onDelete).toHaveBeenCalledWith(OLDER_ID);
  },
};

function renderedBodies(canvasElement: HTMLElement): string[] {
  return Array.from(canvasElement.querySelectorAll(".fp-comment-text")).map(
    (node) => node.textContent ?? ""
  );
}

function makeUser({
  email,
  firstName,
  id,
  lastName,
}: {
  email: string;
  firstName: string;
  id: string;
  lastName: string;
}): User {
  return {
    active: true,
    avatarUrl: null,
    clerkId: `clerk_${id}`,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    email,
    firstName,
    githubUsername: null,
    id,
    lastName,
    linearId: null,
    organizationId: "org-story",
    phoneNumber: null,
    role: ApproverRole.Engineer,
    slackId: null,
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

function olderComment(): TraceCommentItem {
  return makeComment({
    anchorText: "if (!(force && externalSessionId)) { return null; }",
    body: OLDER_BODY,
    createdAt: "2026-06-10T15:00:00.000Z",
    id: OLDER_ID,
    row: OLDER_ROW,
  });
}

function threadedComment(): TraceCommentItem {
  return makeComment({
    anchorText: "const readableNow = result.kind === 'uploaded' && caughtUp;",
    body: THREADED_BODY,
    createdAt: "2026-06-10T16:00:00.000Z",
    id: "comment-threaded",
    mentions: ["user-1"],
    replies: [
      {
        authorAvatarUrl: null,
        authorId: "user-2",
        authorName: "Grace Hopper",
        body: "Confirmed against the projection. The aggregate counts a row the table filters out.",
        canDelete: true,
        canEdit: false,
        createdAt: "2026-06-10T16:20:00.000Z",
        createdAtLabel: "1 hour ago",
        editedAt: null,
        id: "reply-threaded-1",
        mentions: ["user-2"],
        threadId: "thread-comment-threaded",
        updatedAt: "2026-06-10T16:20:00.000Z",
      },
    ],
    row: THREADED_ROW,
  });
}

function longComment(): TraceCommentItem {
  return makeComment({
    anchorText:
      "await this.gateway.forceArchiveOversized({ externalSessionId, fileKey, allowOversized: true })",
    body: "The override reports success the moment the upload is accepted, not when the bytes land, so the panel flips to the rendered transcript while the cloud copy is still catching up. On a multi-megabyte transcript that window is long enough for the reader to see an empty trace and conclude the session was never recorded.",
    createdAt: "2026-06-10T17:00:00.000Z",
    id: "comment-long",
    replies: [
      {
        authorAvatarUrl: null,
        authorId: "user-1",
        authorName: "Ada Lovelace",
        body: "Same shape as the descriptor refetch: the caught-up flag is the only signal that separates readable-now from readable-eventually, and it is dropped one layer up.",
        canDelete: false,
        canEdit: false,
        createdAt: "2026-06-10T17:10:00.000Z",
        createdAtLabel: "40 minutes ago",
        editedAt: null,
        id: "reply-long-1",
        threadId: "thread-comment-long",
        updatedAt: "2026-06-10T17:10:00.000Z",
      },
    ],
    row: 41,
  });
}

function makeComment({
  anchorText,
  body,
  createdAt,
  id,
  mentions,
  replies,
  row,
}: {
  anchorText: string;
  body: string;
  createdAt: string;
  id: string;
  mentions?: string[];
  replies?: TraceCommentItem["replies"];
  row: number;
}): TraceCommentItem {
  return {
    anchor: {
      actor: null,
      endOffset: anchorText.length,
      row,
      selectedText: anchorText,
      sessionId: "session-detail-1",
      sourceText: anchorText,
      startOffset: 0,
      traceId: "trace-session-detail-1",
      turnId: `turn-${row}`,
    },
    artifactId: "session-detail-1",
    authorAvatarUrl: null,
    authorId: "user-1",
    authorName: "Ada Lovelace",
    body,
    canDelete: true,
    canEdit: true,
    createdAt,
    createdAtLabel: "2 hours ago",
    editedAt: null,
    id,
    kind: TraceCommentKind.Comment,
    mentions,
    replies: replies ?? [],
    resolvedAt: null,
    resolvedByAvatarUrl: null,
    resolvedById: null,
    resolvedByName: null,
    status: ThreadStatus.Open,
    surface: CommentSurface.SessionDetail,
    target: { id: "session-detail-1", type: CommentTargetType.Session },
    threadId: `thread-${id}`,
    updatedAt: createdAt,
  };
}
