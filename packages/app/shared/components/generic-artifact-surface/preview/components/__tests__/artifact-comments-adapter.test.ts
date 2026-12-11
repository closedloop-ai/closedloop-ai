import { ThreadSource, ThreadStatus } from "@repo/api/src/types/comment";
import {
  CodeCommentSide,
  CommentAnchorState,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { describe, expect, it } from "vitest";
import {
  type GenericCommentRecord,
  PROTOTYPE_VIEWER,
  prototypeCapabilities,
  recordsToThreads,
} from "../artifact-comments-adapter";

const ARTIFACT_ID = "artifact-1";

function record(
  overrides: Partial<GenericCommentRecord> & { id: string }
): GenericCommentRecord {
  return {
    author: PROTOTYPE_VIEWER,
    body: `Body of ${overrides.id}`,
    context: "",
    time: "5 min ago",
    ...overrides,
  };
}

function onlyThread(records: GenericCommentRecord[]) {
  const threads = recordsToThreads(records, ARTIFACT_ID);
  if (threads.length !== 1) {
    throw new Error(`expected one thread, got ${threads.length}`);
  }
  return threads[0]!;
}

describe("prototypeCapabilities", () => {
  it("offers only trace anchors on the sessions tab and every kind elsewhere", () => {
    expect(prototypeCapabilities(true).anchorKinds).toEqual([
      CommentAnchorKind.Trace,
    ]);
    expect(prototypeCapabilities(false).anchorKinds).toEqual([
      CommentAnchorKind.Artifact,
      CommentAnchorKind.Text,
      CommentAnchorKind.Prototype,
      CommentAnchorKind.Trace,
      CommentAnchorKind.Code,
    ]);
  });
});

describe("recordsToThreads", () => {
  it("nests replies under their root and grants the viewer edit on own comments only", () => {
    const thread = onlyThread([
      record({ id: "root" }),
      record({ author: "Someone Else", id: "reply", parentId: "root" }),
    ]);
    expect(thread.comments.map((c) => c.id)).toEqual(["root", "reply"]);
    expect(thread.comments.map((c) => c.threadId)).toEqual(["root", "root"]);
    expect(thread.comments[0]!.permissions.canEdit).toBe(true);
    expect(thread.comments[1]!.permissions.canEdit).toBe(false);
    expect(thread.permissions.canResolve).toBe(true);
    expect(thread.source).toBe(ThreadSource.Native);
    expect(thread.status).toBe(ThreadStatus.Open);
    expect(thread.anchorState).toBe(CommentAnchorState.Anchored);
    expect(thread.anchor).toEqual({ kind: CommentAnchorKind.Artifact });
  });

  it("makes a GitHub thread read-only with the GitHub source and its link-out", () => {
    const thread = onlyThread([
      record({
        id: "gh",
        source: {
          externalSync: {
            href: "https://github.com/x/y/pull/1",
            label: "GitHub",
            provider: "github",
          },
          provider: "github",
        },
        status: "resolved",
      }),
    ]);
    expect(thread.source).toBe(ThreadSource.Github);
    expect(thread.permissions.canResolve).toBe(false);
    expect(thread.comments[0]!.permissions.canEdit).toBe(false);
    expect(thread.provider.linkOut).toBe("https://github.com/x/y/pull/1");
    expect(thread.status).toBe(ThreadStatus.Resolved);
  });

  it("maps a liveblocks source, and a readOnly flag removes write permissions", () => {
    const thread = onlyThread([
      record({ id: "lb", source: { provider: "liveblocks", readOnly: true } }),
    ]);
    expect(thread.source).toBe(ThreadSource.Liveblocks);
    expect(thread.permissions.canEdit).toBe(false);
    expect(thread.comments[0]!.permissions.canDelete).toBe(false);
  });

  it("builds a trace anchor from the legacy trace row and preview", () => {
    const thread = onlyThread([
      record({ anchorPreview: "hello", id: "t", traceRow: 4 }),
    ]);
    expect(thread.anchor).toEqual({
      endOffset: 5,
      kind: CommentAnchorKind.Trace,
      row: 4,
      selectedText: "hello",
      sourceText: "hello",
      startOffset: 0,
      traceId: "t",
      turnId: "t",
    });
  });

  it("defaults a trace anchor with no row or preview to row 0 and empty text", () => {
    const thread = onlyThread([
      record({ anchor: { kind: CommentAnchorKind.Trace }, id: "t" }),
    ]);
    expect(thread.anchor).toMatchObject({
      endOffset: 0,
      row: 0,
      selectedText: "",
    });
  });

  it("builds a text anchor quoting the preview", () => {
    const thread = onlyThread([
      record({
        anchor: { kind: CommentAnchorKind.Text },
        anchorPreview: "quoted",
        id: "x",
      }),
    ]);
    expect(thread.anchor).toEqual({
      documentVersion: 1,
      kind: CommentAnchorKind.Text,
      quote: { exact: "quoted", prefix: "", suffix: "" },
    });
  });

  it("uses the record version and preview for a prototype anchor", () => {
    const thread = onlyThread([
      record({
        anchor: { kind: CommentAnchorKind.Prototype },
        anchorPreview: "Button",
        id: "p",
        version: "v2",
      }),
    ]);
    expect(thread.anchor).toEqual({
      anchorId: "p",
      kind: CommentAnchorKind.Prototype,
      prototypeVersionId: "v2",
      route: "/",
      textContext: "Button",
    });
  });

  it("falls back to the record id and no text context for a bare prototype anchor", () => {
    const thread = onlyThread([
      record({ anchor: { kind: CommentAnchorKind.Prototype }, id: "p" }),
    ]);
    expect(thread.anchor).toMatchObject({
      prototypeVersionId: "p",
      textContext: undefined,
    });
  });

  it("builds a code anchor with the preview as path", () => {
    const thread = onlyThread([
      record({
        anchor: { kind: CommentAnchorKind.Code },
        anchorPreview: "src/a.ts",
        id: "c",
      }),
    ]);
    expect(thread.anchor).toEqual({
      commitSha: "0".repeat(40),
      endLine: null,
      kind: CommentAnchorKind.Code,
      path: "src/a.ts",
      repository: "c",
      side: CodeCommentSide.Right,
    });
  });
});
