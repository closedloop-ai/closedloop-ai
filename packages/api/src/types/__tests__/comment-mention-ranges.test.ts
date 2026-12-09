import { describe, expect, it } from "vitest";
import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  TraceCommentKind,
  traceCommentDraftSchema,
  traceCommentReplyDraftSchema,
  traceCommentUpdateSchema,
} from "../comment";
import { CommentAnchorKind } from "../comment-anchor-kind";
import { TRACE_COMMENT_MENTION_RANGES_MAX } from "../comment-mention-range";
import {
  CommentBodyFormat,
  commentDtoSchema,
  createCommentThreadRequestSchema,
  editCommentRequestSchema,
  replyToCommentThreadRequestSchema,
} from "../comment-thread-dto";
import { traceCommentResponseSchema } from "../trace-comment-response";

const RANGES = [{ userId: "u-ada", start: 3, end: 7 }];

const WRITES = [
  [
    "traceCommentDraftSchema",
    traceCommentDraftSchema,
    {
      anchor: {
        traceId: "trace-1",
        turnId: "turn-1",
        row: 0,
        selectedText: "quote",
        sourceText: "a quote row",
        startOffset: 2,
        endOffset: 7,
      },
      body: "hi @Ada",
    },
  ],
  [
    "traceCommentReplyDraftSchema",
    traceCommentReplyDraftSchema,
    { body: "hi @Ada" },
  ],
  ["traceCommentUpdateSchema", traceCommentUpdateSchema, { body: "hi @Ada" }],
  [
    "createCommentThreadRequestSchema",
    createCommentThreadRequestSchema,
    {
      anchor: { kind: CommentAnchorKind.Artifact },
      body: "hi @Ada",
      clientId: "local-1",
    },
  ],
  [
    "replyToCommentThreadRequestSchema",
    replyToCommentThreadRequestSchema,
    { body: "hi @Ada", clientId: "local-1" },
  ],
  [
    "editCommentRequestSchema",
    editCommentRequestSchema,
    { body: "hi @Ada", expectedRevision: 0 },
  ],
] as const;

const MALFORMED = [
  ["a non-array", "3-7"],
  ["a fractional offset", [{ userId: "u-ada", start: 3.5, end: 7 }]],
  ["a negative start", [{ userId: "u-ada", start: -1, end: 7 }]],
  ["a zero end", [{ userId: "u-ada", start: 0, end: 0 }]],
  ["an empty userId", [{ userId: "", start: 3, end: 7 }]],
  ["a missing userId", [{ start: 3, end: 7 }]],
  [
    "more ranges than the cap",
    Array.from({ length: TRACE_COMMENT_MENTION_RANGES_MAX + 1 }, () => ({
      userId: "u-ada",
      start: 3,
      end: 7,
    })),
  ],
] as const;

describe.each(WRITES)("%s mentionRanges (PLN-2257)", (_name, schema, base) => {
  it("keeps well-formed ranges", () => {
    expect(
      schema.parse({ ...base, mentionRanges: RANGES }).mentionRanges
    ).toEqual(RANGES);
  });

  it("leaves the key out when the client omits it", () => {
    expect(Object.hasOwn(schema.parse(base), "mentionRanges")).toBe(false);
  });

  it.each(MALFORMED)(
    "reads %s as absent and keeps the write",
    (_label, value) => {
      const parsed = schema.safeParse({ ...base, mentionRanges: value });
      expect(parsed.success).toBe(true);
      expect(parsed.data?.mentionRanges).toBeUndefined();
      expect(parsed.data?.body).toBe(base.body);
    }
  );
});

const COMMENT_DTO = {
  id: "c-1",
  threadId: "t-1",
  author: { id: "u-1", name: null, avatarUrl: null },
  body: "hi @Ada",
  bodyFormat: CommentBodyFormat.RichV1,
  mentions: ["u-ada"],
  revision: 0,
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  editedAt: null,
  permissions: {
    canEdit: true,
    canDelete: true,
    canResolve: true,
    canReopen: true,
    canRetrySync: false,
  },
};

const TRACE_REPLY = {
  id: "r-1",
  threadId: "t-1",
  body: "hi @Ada",
  mentions: ["u-ada"],
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
  editedAt: null,
  authorId: "u-1",
  authorName: null,
  authorAvatarUrl: null,
  canEdit: true,
  canDelete: true,
};

const TRACE_COMMENT = {
  ...TRACE_REPLY,
  id: "c-1",
  target: { type: CommentTargetType.Session, id: "s-1" },
  artifactId: "a-1",
  surface: CommentSurface.SessionDetail,
  kind: TraceCommentKind.Comment,
  anchor: {
    traceId: "trace-1",
    turnId: "turn-1",
    row: 0,
    selectedText: "quote",
    sourceText: "a quote row",
    startOffset: 2,
    endOffset: 7,
  },
  status: ThreadStatus.Open,
  resolvedAt: null,
  resolvedById: null,
  resolvedByName: null,
  resolvedByAvatarUrl: null,
};

describe("read schemas carry mentionRanges (PLN-2257)", () => {
  it("round-trips the field on a CommentDto", () => {
    expect(
      commentDtoSchema.parse({ ...COMMENT_DTO, mentionRanges: RANGES })
        .mentionRanges
    ).toEqual(RANGES);
  });

  it("reads a payload from a server that predates the field", () => {
    expect(commentDtoSchema.parse(COMMENT_DTO).mentionRanges).toBeUndefined();
    expect(
      traceCommentResponseSchema.parse(TRACE_COMMENT).mentionRanges
    ).toBeUndefined();
  });

  it("fails the read on a malformed range rather than dropping it", () => {
    const malformed = [{ userId: "u-ada", start: "3", end: 7 }];
    expect(
      commentDtoSchema.safeParse({ ...COMMENT_DTO, mentionRanges: malformed })
        .success
    ).toBe(false);
    expect(
      traceCommentResponseSchema.safeParse({
        ...TRACE_COMMENT,
        mentionRanges: malformed,
      }).success
    ).toBe(false);
    expect(
      traceCommentResponseSchema.safeParse({
        ...TRACE_COMMENT,
        replies: [{ ...TRACE_REPLY, mentionRanges: malformed }],
      }).success
    ).toBe(false);
  });
});
