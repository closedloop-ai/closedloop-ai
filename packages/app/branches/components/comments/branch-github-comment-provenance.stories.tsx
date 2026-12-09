import { BranchPrCommentKind } from "@repo/api/src/types/branch";
import { ThreadStatus } from "@repo/api/src/types/comment";
import type {
  CommentProviderDto,
  CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import type { Meta, StoryObj } from "@storybook/react";
import {
  githubThread,
  makeComment,
  NO_PERMISSIONS,
} from "../../../shared/components/comments/comments-pane.fixtures";
import { BranchGitHubCommentProvenance } from "./branch-github-comment-provenance";

const THREAD_ID = "gh-review";
const ROOT_LINK = "https://github.com/acme/web/pull/1#discussion_r1";
const REPLY_LINK = "https://github.com/acme/web/pull/1#discussion_r2";

const meta = {
  argTypes: {
    comment: { control: false },
    linkOutGranted: { control: "boolean" },
    thread: { control: false },
  },
  component: BranchGitHubCommentProvenance,
  decorators: [
    (Story) => (
      <div className="mx-auto max-w-md bg-background p-4">
        <Story />
      </div>
    ),
  ],
  tags: ["stable", "autodocs"],
  title:
    "Composites/Artifacts/Branches/Branch Detail/Branch GitHub Comment Provenance",
} satisfies Meta<typeof BranchGitHubCommentProvenance>;

export default meta;

type Story = StoryObj<typeof meta>;

const openThread = reviewThread(ThreadStatus.Open);
const resolvedThread = reviewThread(ThreadStatus.Resolved);

export const Default: Story = {
  args: {
    comment: replyOf(openThread),
    linkOutGranted: true,
    thread: openThread,
  },
};

export const Root: Story = {
  args: {
    comment: rootOf(openThread),
    linkOutGranted: true,
    thread: openThread,
  },
};

export const Resolved: Story = {
  args: {
    comment: replyOf(resolvedThread),
    linkOutGranted: true,
    thread: resolvedThread,
  },
};

export const LinkOutNotGranted: Story = {
  args: {
    comment: replyOf(openThread),
    linkOutGranted: false,
    thread: openThread,
  },
};

export const UnknownKind: Story = {
  args: (() => {
    const thread = reviewThread(ThreadStatus.Open, { replyKindKnown: false });
    return { comment: replyOf(thread), linkOutGranted: true, thread };
  })(),
};

function reviewThread(
  status: ThreadStatus,
  { replyKindKnown = true }: { replyKindKnown?: boolean } = {}
): CommentThreadDto {
  return githubThread(THREAD_ID, {
    comments: [
      providerComment(0, {
        kind: BranchPrCommentKind.Review,
        linkOut: ROOT_LINK,
        stale: false,
      }),
      providerComment(1, {
        author: {
          avatarUrl: null,
          displayName: null,
          login: "reply-reviewer",
          profileUrl: null,
        },
        ...(replyKindKnown ? { kind: BranchPrCommentKind.ReviewReply } : {}),
        linkOut: REPLY_LINK,
        stale: true,
      }),
    ],
    provider: { linkOut: ROOT_LINK },
    status,
  });
}

function providerComment(index: number, provider: CommentProviderDto) {
  return makeComment({
    author: { avatarUrl: null, id: `gh-${index}`, name: `Reviewer ${index}` },
    body: `Body ${index}`,
    id: `${THREAD_ID}-${index}`,
    permissions: NO_PERMISSIONS,
    provider,
    threadId: THREAD_ID,
  });
}

function rootOf(thread: CommentThreadDto) {
  const [root] = thread.comments;
  if (!root) {
    throw new Error(`${thread.id} has no comments`);
  }
  return root;
}

function replyOf(thread: CommentThreadDto) {
  const reply = thread.comments[1];
  if (!reply) {
    throw new Error(`${thread.id} has no reply`);
  }
  return reply;
}
