import { CommentAnchorState } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { Editor, Node } from "@tiptap/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  githubThread,
  makeThread,
  traceAnchor,
} from "../../components/comments/comments-pane.fixtures";
import {
  createArtifactAnchorAdapter,
  createCodeAnchorAdapter,
  createCommentAnchorRegistry,
  createTextCommentAnchorAdapter,
  createTraceAnchorAdapter,
} from "../comment-anchor-adapters";

const { mockScrollToAnchor } = vi.hoisted(() => ({
  mockScrollToAnchor: vi.fn<(threadId: string) => void>(),
}));

vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: mockScrollToAnchor,
}));

const CODE_LOCATION = /comments-pane\.tsx:\d+$/;
const DOCUMENT_VERSION = 3;

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  mockScrollToAnchor.mockReset();
});

function twoParagraphEditor(): Editor {
  const editor = new Editor({
    extensions: [
      Node.create({ name: "doc", topNode: true, content: "block+" }),
      Node.create({
        name: "paragraph",
        group: "block",
        content: "inline*",
        parseHTML: () => [{ tag: "p" }],
        renderHTML: () => ["p", 0],
      }),
      Node.create({ name: "text", group: "inline" }),
    ],
    content: {
      type: "doc",
      content: ["First block", "Second block"].map((text) => ({
        type: "paragraph",
        content: [{ type: "text", text }],
      })),
    },
  });
  editors.push(editor);
  return editor;
}

function sessionRegistry() {
  const jumpToRow = vi.fn();
  const selection = traceAnchor("selected words", { row: 12 });
  const { kind: _kind, ...traceText } = selection;
  const captureSelection = vi.fn(() => traceText);
  const registry = createCommentAnchorRegistry([
    createArtifactAnchorAdapter(),
    createTraceAnchorAdapter({ captureSelection, jumpToRow }),
  ]);
  return { registry, jumpToRow, captureSelection, selection };
}

describe("comment anchor registry (PLN-2162 M2.5)", () => {
  it("declares as revealable only the kinds whose adapter can reveal", () => {
    expect(sessionRegistry().registry.revealableAnchorKinds).toEqual([
      CommentAnchorKind.Trace,
    ]);
  });

  it("captures a trace selection as a trace anchor, and the whole artifact as itself", () => {
    const { registry, selection } = sessionRegistry();

    expect(registry.capture(CommentAnchorKind.Trace)).toEqual(selection);
    expect(registry.capture(CommentAnchorKind.Artifact)).toEqual({
      kind: CommentAnchorKind.Artifact,
    });
    expect(registry.capture(CommentAnchorKind.Code)).toBeNull();
  });

  it("reveals a trace thread by jumping to its row", () => {
    const { registry, jumpToRow } = sessionRegistry();
    const thread = makeThread({
      id: "t",
      anchor: traceAnchor("x", { row: 40 }),
    });

    expect(registry.reveal(thread)).toBe(true);
    expect(jumpToRow).toHaveBeenCalledWith(40, thread.anchor);
  });

  it("does not reveal a placement the server no longer holds, or a kind it has no adapter for", () => {
    const { registry, jumpToRow } = sessionRegistry();
    const orphaned = makeThread({
      id: "t",
      anchorState: CommentAnchorState.Orphaned,
    });

    expect(registry.reveal(orphaned)).toBe(false);
    expect(registry.reveal(githubThread("g"))).toBe(false);
    expect(registry.resolve(githubThread("g"))).toBeNull();
    expect(jumpToRow).not.toHaveBeenCalled();
  });

  it("resolves a GitHub thread to its path:line and link-out, and never reveals it in-app", () => {
    const registry = createCommentAnchorRegistry([createCodeAnchorAdapter()]);
    const thread = githubThread("g", {
      provider: { linkOut: "https://github.com/o/r/pull/1#c1" },
    });

    expect(registry.revealableAnchorKinds).toEqual([]);
    expect(registry.resolve(thread)).toEqual({
      label: expect.stringMatching(CODE_LOCATION),
      linkOut: "https://github.com/o/r/pull/1#c1",
    });
    expect(registry.reveal(thread)).toBe(false);
  });
});

describe("createTextCommentAnchorAdapter (PLN-2187 T-6.1)", () => {
  it("captures the editor's selection as a text anchor at the document version", () => {
    const editor = twoParagraphEditor();
    editor.commands.setTextSelection({ from: 7, to: 20 });
    const adapter = createTextCommentAnchorAdapter({
      getEditor: () => editor,
      documentVersion: DOCUMENT_VERSION,
    });

    expect(adapter.capture()).toEqual({
      kind: CommentAnchorKind.Text,
      documentVersion: DOCUMENT_VERSION,
      quote: { exact: "block\nSecond", prefix: "First ", suffix: " block" },
      position: { start: 6, end: 18 },
    });
  });

  it("captures nothing without an editor or a selection", () => {
    const editor = twoParagraphEditor();
    editor.commands.setTextSelection(3);

    expect(
      createTextCommentAnchorAdapter({
        getEditor: () => null,
        documentVersion: DOCUMENT_VERSION,
      }).capture()
    ).toBeNull();
    expect(
      createTextCommentAnchorAdapter({
        getEditor: () => editor,
        documentVersion: DOCUMENT_VERSION,
      }).capture()
    ).toBeNull();
  });

  it("labels a thread with its quote and reveals it by scrolling to its mark", () => {
    const registry = createCommentAnchorRegistry([
      createTextCommentAnchorAdapter({
        getEditor: () => null,
        documentVersion: DOCUMENT_VERSION,
      }),
    ]);
    const thread = makeThread({
      id: "th_text",
      anchor: {
        kind: CommentAnchorKind.Text,
        documentVersion: DOCUMENT_VERSION,
        quote: { exact: "the quoted words", prefix: "", suffix: "" },
      },
    });

    expect(registry.revealableAnchorKinds).toEqual([CommentAnchorKind.Text]);
    expect(registry.resolve(thread)).toEqual({
      label: "the quoted words",
      linkOut: null,
    });
    expect(registry.reveal(thread)).toBe(true);
    expect(mockScrollToAnchor).toHaveBeenCalledExactlyOnceWith("th_text");
  });
});
