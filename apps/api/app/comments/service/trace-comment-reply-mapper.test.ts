import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  TRACE_COMMENT_METADATA_KIND,
  TRACE_COMMENT_SCHEMA_VERSION,
} from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: { JsonNull: Symbol("JsonNull") },
  withDb: vi.fn(),
}));

import { textBody } from "../mention-body";
import { commentAnchorToStoredJson } from "./trace-comment-anchor-json";
import {
  mapTraceCommentRow,
  type TraceCommentAuthor,
  type TraceCommentRow,
} from "./trace-comment-reply-mapper";

const VIEWER = "user-viewer";
const GRACE = "user-grace";
const AT = new Date("2026-11-01T00:00:00.000Z");

const members = new Map<string, TraceCommentAuthor>([
  [
    GRACE,
    {
      id: GRACE,
      firstName: "Gracie",
      lastName: "Hopper",
      email: "grace@example.com",
      avatarUrl: null,
    },
  ],
]);

type CommentRow = TraceCommentRow["comments"][number];

function comment(id: string, plainText: string, body: unknown): CommentRow {
  return {
    id,
    authorId: VIEWER,
    plainText,
    body,
    editedAt: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

function mapRow(comments: CommentRow[]) {
  const row: TraceCommentRow = {
    id: "thread-1",
    organizationId: "org-1",
    artifactId: "artifact-1",
    status: ThreadStatus.Open,
    resolvedAt: null,
    resolvedById: null,
    metadata: {
      kind: TRACE_COMMENT_METADATA_KIND,
      schemaVersion: TRACE_COMMENT_SCHEMA_VERSION,
      targetType: CommentTargetType.Session,
      surface: CommentSurface.SessionDetail,
    },
    anchor: commentAnchorToStoredJson({
      kind: CommentAnchorKind.Trace,
      traceId: "trace-1",
      turnId: "turn-1",
      row: 1,
      selectedText: "selected",
      sourceText: "selected text",
      startOffset: 0,
      endOffset: 8,
    }),
    syncStates: [],
    createdAt: AT,
    updatedAt: AT,
    comments,
  };
  const [mapped] = mapTraceCommentRow(
    row,
    members,
    {
      artifactId: "artifact-1",
      target: { type: CommentTargetType.Session, id: "artifact-1" },
      surface: CommentSurface.SessionDetail,
    },
    VIEWER
  );
  if (!mapped) {
    throw new Error("expected the row to map");
  }
  return mapped;
}

const positioned = (id: string) =>
  comment(
    id,
    "cc @Grace Hopper",
    textBody(
      "cc @Grace Hopper",
      [GRACE],
      [{ userId: GRACE, start: 3, end: 16 }]
    )
  );

describe("mapTraceCommentRow mention text (PLN-2257 T-3.4)", () => {
  it("spells a positioned mention by the member's current name, on the root and each reply", () => {
    const mapped = mapRow([positioned("root"), positioned("reply")]);
    const expected = {
      body: "cc @Gracie Hopper",
      mentionRanges: [{ userId: GRACE, start: 3, end: 17 }],
    };

    expect(mapped).toMatchObject(expected);
    expect(mapped.replies?.[0]).toMatchObject(expected);
  });

  it("keeps a comment's stored text, with no ranges, when its body places no mention", () => {
    const legacy = (id: string) =>
      comment(id, "cc @Grace Hopper", textBody("cc @Grace Hopper", [GRACE]));
    const mapped = mapRow([legacy("root"), legacy("reply")]);

    expect(mapped.body).toBe("cc @Grace Hopper");
    expect(mapped).not.toHaveProperty("mentionRanges");
    expect(mapped.replies?.[0]?.body).toBe("cc @Grace Hopper");
    expect(mapped.replies?.[0]).not.toHaveProperty("mentionRanges");
  });
});
