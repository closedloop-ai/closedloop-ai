import {
  CommentTargetType,
  type TraceComment,
} from "@repo/api/src/types/comment";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1", organizationId: "org-1" },
  clerkUserId: "clerk-1",
  create: vi.fn(),
  update: vi.fn(),
  reply: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context: { params: Promise<unknown> }) =>
      handler(
        { user: mocks.user, clerkUserId: mocks.clerkUserId },
        request,
        context.params
      ),
}));

vi.mock("./service", () => ({
  traceCommentsService: {
    create: mocks.create,
    update: mocks.update,
    reply: mocks.reply,
    delete: mocks.delete,
  },
}));

import {
  createMockRequest,
  createMockRouteContext,
} from "@/__tests__/utils/auth-helpers";
import {
  createTraceCommentsDeleteHandler,
  createTraceCommentsPatchHandler,
  createTraceCommentsPostHandler,
  createTraceCommentsReplyPostHandler,
} from "./route-handlers";

const PINNED_DESKTOP_SENDER_SHA = "567b335797";

const ORIGIN = "https://api.example.test";
const SESSION_ID = "session-1";
const BRANCH_ID = "branch-1";
const COMMENT_ID = "0199d0f8-1d4a-7c3e-9b2a-5f6e7d8c9b0c";
const SESSION_QUERY = "?computeTargetId=ct-1";

const previousBuildCreateBody = {
  anchor: {
    traceId: "trace-1",
    turnId: "turn-1",
    row: 0,
    selectedText: "selected",
    sourceText: "selected text",
    startOffset: 0,
    endOffset: 8,
    sessionId: "external-session-1",
    actor: { name: "Agent", human: null },
  },
  body: "a comment from an older desktop build",
  clientId: "local-comment-row-1",
};
const previousBuildCreateBodyWithConditionalSpreads = {
  anchor: {
    traceId: "trace-2",
    turnId: "turn-2",
    row: 3,
    selectedText: "flagged",
    sourceText: "flagged text",
    startOffset: 0,
    endOffset: 7,
    sessionId: null,
    actor: { name: "Kerensa Whitlock", human: "Kerensa Whitlock" },
  },
  body: "a parsing-bug report from an older desktop build",
  clientId: "local-comment-row-2",
  mentions: ["6f1c2f4e-6a3d-4c2b-9a77-0f5c1d2e3b48"],
  kind: "parsing_bug",
};
const previousBuildUpdateBody = { body: "an edit from an older desktop build" };
const previousBuildReplyBody = {
  body: "a reply from an older desktop build",
  clientId: "local-reply-row-1",
};

const sampleComment = { id: COMMENT_ID } as TraceComment;

const pinnedRoutes = [
  {
    label: "session, compute target saved",
    targetType: CommentTargetType.Session,
    targetId: SESSION_ID,
    expectedComputeTargetId: "ct-1",
    collectionUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments${SESSION_QUERY}`,
    memberUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments/${COMMENT_ID}${SESSION_QUERY}`,
    repliesUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments/${COMMENT_ID}/replies${SESSION_QUERY}`,
  },
  {
    label: "session, no compute target saved",
    targetType: CommentTargetType.Session,
    targetId: SESSION_ID,
    expectedComputeTargetId: null,
    collectionUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments`,
    memberUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments/${COMMENT_ID}`,
    repliesUrl: `${ORIGIN}/agent-sessions/${SESSION_ID}/trace-comments/${COMMENT_ID}/replies`,
  },
  {
    label: "branch",
    targetType: CommentTargetType.Branch,
    targetId: BRANCH_ID,
    expectedComputeTargetId: null,
    collectionUrl: `${ORIGIN}/branches/${BRANCH_ID}/trace-comments`,
    memberUrl: `${ORIGIN}/branches/${BRANCH_ID}/trace-comments/${COMMENT_ID}`,
    repliesUrl: `${ORIGIN}/branches/${BRANCH_ID}/trace-comments/${COMMENT_ID}/replies`,
  },
] as const;

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each(pinnedRoutes)(
  `trace-comment writes accept the desktop sender at ${PINNED_DESKTOP_SENDER_SHA} ($label)`,
  (route) => {
    const context = createMockRouteContext({
      id: route.targetId,
      commentId: COMMENT_ID,
    });

    it("accepts that build's create payload", async () => {
      mocks.create.mockResolvedValue(sampleComment);

      const response = await createTraceCommentsPostHandler(route.targetType)(
        createMockRequest({
          url: route.collectionUrl,
          method: "POST",
          body: previousBuildCreateBody,
        }),
        context
      );

      expect(response.status).toBe(200);
      expect(mocks.create.mock.calls[0][0].draft).toEqual(
        previousBuildCreateBody
      );
      expect(mocks.create.mock.calls[0][0].computeTargetId).toBe(
        route.expectedComputeTargetId
      );
      expect(mocks.create.mock.calls[0][0].surface).toBeUndefined();
    });

    it("accepts that build's create payload with mentions and kind", async () => {
      mocks.create.mockResolvedValue(sampleComment);

      const response = await createTraceCommentsPostHandler(route.targetType)(
        createMockRequest({
          url: route.collectionUrl,
          method: "POST",
          body: previousBuildCreateBodyWithConditionalSpreads,
        }),
        context
      );

      expect(response.status).toBe(200);
      expect(mocks.create.mock.calls[0][0].draft).toEqual(
        previousBuildCreateBodyWithConditionalSpreads
      );
      expect(mocks.create.mock.calls[0][0].computeTargetId).toBe(
        route.expectedComputeTargetId
      );
      expect(mocks.create.mock.calls[0][0].surface).toBeUndefined();
    });

    it.each([
      previousBuildUpdateBody,
      {
        ...previousBuildUpdateBody,
        mentions: ["6f1c2f4e-6a3d-4c2b-9a77-0f5c1d2e3b48"],
      },
    ])("accepts that build's update payload %#", async (body) => {
      mocks.update.mockResolvedValue({ ok: true, value: sampleComment });

      const response = await createTraceCommentsPatchHandler(route.targetType)(
        createMockRequest({
          url: route.memberUrl,
          method: "PATCH",
          body,
        }),
        context
      );

      expect(response.status).toBe(200);
      expect(mocks.update.mock.calls[0][0].update).toEqual(body);
      expect(mocks.update.mock.calls[0][0].computeTargetId).toBe(
        route.expectedComputeTargetId
      );
      expect(mocks.update.mock.calls[0][0].surface).toBeUndefined();
    });

    it.each([
      previousBuildReplyBody,
      {
        ...previousBuildReplyBody,
        mentions: ["6f1c2f4e-6a3d-4c2b-9a77-0f5c1d2e3b48"],
      },
    ])("accepts that build's reply payload %#", async (body) => {
      mocks.reply.mockResolvedValue({ ok: true, value: sampleComment });

      const response = await createTraceCommentsReplyPostHandler(
        route.targetType
      )(
        createMockRequest({
          url: route.repliesUrl,
          method: "POST",
          body,
        }),
        context
      );

      expect(response.status).toBe(200);
      expect(mocks.reply.mock.calls[0][0].draft).toEqual(body);
      expect(mocks.reply.mock.calls[0][0].computeTargetId).toBe(
        route.expectedComputeTargetId
      );
      expect(mocks.reply.mock.calls[0][0].surface).toBeUndefined();
    });

    it("accepts that build's delete request", async () => {
      mocks.delete.mockResolvedValue({ ok: true, value: { deleted: true } });

      const response = await createTraceCommentsDeleteHandler(route.targetType)(
        createMockRequest({ url: route.memberUrl, method: "DELETE" }),
        context
      );

      expect(response.status).toBe(200);
      expect(mocks.delete.mock.calls[0][0].commentId).toBe(COMMENT_ID);
      expect(mocks.delete.mock.calls[0][0].computeTargetId).toBe(
        route.expectedComputeTargetId
      );
      expect(mocks.delete.mock.calls[0][0].surface).toBeUndefined();
    });
  }
);
