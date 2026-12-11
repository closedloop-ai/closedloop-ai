import {
  type AgentSessionDetail,
  SessionPrLifecycleStatus,
} from "@repo/api/src/types/agent-session";
import { CommentSurface } from "@repo/api/src/types/comment";
import { traceTextAnchorToCommentAnchor } from "@repo/api/src/types/comment-anchor";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionDetailFixture } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { SESSION_EXAMPLE_ROWS } from "@repo/app/documents/components/artifact-activity/activity-example-timelines.fixtures";
import {
  makeComment,
  makeThread,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import { createCommentsHttpFixture } from "@repo/app/shared/storybook/comments-http-fixture";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { activityFeedRoute } from "./branch-detail-fixtures";
import { liveAppShellRoutes } from "./live-app-fixtures";

export const sessionDetailFixture: AgentSessionDetail =
  createAgentSessionDetailFixture({
    branchArtifactId: "branch-fea-1707",
    prs: [
      {
        num: 6921,
        status: SessionPrLifecycleStatus.Merged,
        title: "Shared agent sessions detail foundation",
      },
      {
        num: 6934,
        status: SessionPrLifecycleStatus.Open,
        title: "Session detail trace comments",
      },
    ],
    prsMerged: 1,
  });

export const SESSION_DETAIL_ID = sessionDetailFixture.id;
export const runningSessionDetailFixture: AgentSessionDetail = {
  ...sessionDetailFixture,
  endedAt: null,
  status: SESSION_STATUS.ACTIVE,
};

const FIRST_PROMPT = "Please inspect the shared session detail screen.";

export const sessionTraceCommentsFixture: CommentThreadDto[] = [
  traceComment(
    1,
    "shared session detail screen",
    "This is the screen the desktop and web shells both mount; check both.",
    { id: "user-priya", name: "Priya Shah" }
  ),
  traceComment(
    2,
    "inspect",
    "Worth adding the trace comments rail to the inspection pass too.",
    { id: "user_test", name: "Dana Reyes" }
  ),
];

const LONG_COMMENT_BODIES = [
  "This is the branch that swallows the transport rejection. It resolves to `unavailable` before the mutation ever reaches the gateway, so the button re-enables and the panel keeps claiming the transcript can still be synced from this machine.",
  "Second pass: the same defect shows up on the retry path, and the notice copy below it says 'you can try again', which is only true for the retryable result, not this one.",
] as const;

export const sessionLongCommentsFixture: CommentThreadDto[] =
  sessionTraceCommentsFixture.map((thread, index) => ({
    ...thread,
    comments: thread.comments.map((comment) => ({
      ...comment,
      body:
        LONG_COMMENT_BODIES[index % LONG_COMMENT_BODIES.length] ?? comment.body,
    })),
  }));

/** Unified comment reads and writes through the production Session route. */
export function sessionDetailRoutes(
  session: AgentSessionDetail,
  comments: CommentThreadDto[] = sessionTraceCommentsFixture
): FixtureRoute[] {
  const api = createCommentsHttpFixture({
    [session.id]: {
      artifactId: session.id,
      policyKey: CommentPolicyKey.NativeSession,
    },
  });
  api.threadsByArtifact.set(session.id, comments);
  return [
    ...liveAppShellRoutes,
    ...api.routes,
    activityFeedRoute(
      `/agent-sessions/${session.id}/activity`,
      SESSION_EXAMPLE_ROWS
    ),
    {
      method: "GET",
      path: `/agent-sessions/${session.id}`,
      respond: () => session,
    },
  ];
}

export const sessionDetailApiRoutes = sessionDetailRoutes(sessionDetailFixture);

function traceComment(
  index: number,
  selectedText: string,
  body: string,
  author: { id: string; name: string }
): CommentThreadDto {
  const startOffset = FIRST_PROMPT.indexOf(selectedText);
  const id = `trace-thread-${index}`;
  return makeThread({
    id,
    artifactId: SESSION_DETAIL_ID,
    surface: CommentSurface.SessionDetail,
    anchor: traceTextAnchorToCommentAnchor({
      actor: { human: "Ada Lovelace", name: null },
      endOffset: startOffset + selectedText.length,
      row: 0,
      selectedText,
      sessionId: SESSION_DETAIL_ID,
      sourceText: FIRST_PROMPT,
      startOffset,
      traceId: `${SESSION_DETAIL_ID}:row-0`,
      turnId: `${SESSION_DETAIL_ID}:turn-0`,
    }),
    comments: [
      makeComment({
        id: `trace-comment-${index}`,
        threadId: id,
        body,
        author: { ...author, avatarUrl: null },
      }),
    ],
  });
}
