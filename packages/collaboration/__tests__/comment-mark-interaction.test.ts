// @vitest-environment jsdom
import { createDocumentExtensions } from "@repo/document-schema/extensions";
import {
  COMMENT_MARK_THREAD_ID_ATTRIBUTE,
  LiveblocksSchemaName,
  liveblocksSchemaExtensions,
} from "@repo/document-schema/liveblocks";
import { Editor, type JSONContent } from "@tiptap/core";
import { DOMParser as ProseMirrorDOMParser } from "@tiptap/pm/model";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CommentMarkInteraction,
  setCommentThreadSelectHandler,
  setOpenCommentThreads,
} from "../client/comment-mark-interaction";

const HIDDEN = "data-hidden";
const OPEN = "th_open";
const RESOLVED = "th_resolved";
const ORPHANED = "th_orphaned";

const editors: Editor[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  document.body.innerHTML = "";
});

function marked(value: string, threadId: string, orphan = false): JSONContent {
  return {
    type: "text",
    text: value,
    marks: [
      {
        type: LiveblocksSchemaName.CommentMark,
        attrs: { orphan, threadId },
      },
    ],
  };
}

function mount(openThreadIds: ReadonlySet<string>) {
  const onSelectThread = vi.fn<(threadId: string) => void>();
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      ...createDocumentExtensions({ undoRedo: false }),
      ...liveblocksSchemaExtensions,
      CommentMarkInteraction.configure({ onSelectThread, openThreadIds }),
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Plain " },
            marked("open words", OPEN),
            { type: "text", text: " between " },
            marked("resolved words", RESOLVED),
            { type: "text", text: " and " },
            marked("orphaned words", ORPHANED, true),
          ],
        },
      ],
    },
  });
  editors.push(editor);
  return { editor, onSelectThread };
}

function markOf(editor: Editor, threadId: string): HTMLElement {
  const mark = editor.view.dom.querySelector<HTMLElement>(
    `[${COMMENT_MARK_THREAD_ID_ATTRIBUTE}="${threadId}"]`
  );
  if (mark === null) {
    throw new Error(`no mark for ${threadId}`);
  }
  return mark;
}

function click(element: Element): void {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

describe("CommentMarkInteraction (PLN-2187 T-6.2)", () => {
  it("marks every comment mark whose thread is not open as hidden", () => {
    const { editor } = mount(new Set([OPEN, ORPHANED]));

    expect(markOf(editor, OPEN).hasAttribute(HIDDEN)).toBe(false);
    expect(markOf(editor, ORPHANED).hasAttribute(HIDDEN)).toBe(false);
    expect(markOf(editor, RESOLVED).hasAttribute(HIDDEN)).toBe(true);
  });

  it("follows the open threads it is given", () => {
    const { editor } = mount(new Set([OPEN]));

    setOpenCommentThreads(editor, new Set([RESOLVED]));

    expect(markOf(editor, OPEN).hasAttribute(HIDDEN)).toBe(true);
    expect(markOf(editor, RESOLVED).hasAttribute(HIDDEN)).toBe(false);
  });

  it("hides a closed thread's mark that an edit draws after mount", () => {
    const { editor } = mount(new Set([OPEN]));

    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [marked("later words", RESOLVED)],
    });

    const marks = editor.view.dom.querySelectorAll(
      `[${COMMENT_MARK_THREAD_ID_ATTRIBUTE}="${RESOLVED}"]`
    );
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.hasAttribute(HIDDEN)).toBe(true);
    }
  });

  it("selects the thread of a clicked mark only when it is open and placed", () => {
    const { editor, onSelectThread } = mount(new Set([OPEN, ORPHANED]));

    click(markOf(editor, RESOLVED));
    click(markOf(editor, ORPHANED));
    click(editor.view.dom.querySelector("p") as Element);
    expect(onSelectThread).not.toHaveBeenCalled();

    click(markOf(editor, OPEN));
    expect(onSelectThread).toHaveBeenCalledExactlyOnceWith(OPEN);
  });

  it("selects nothing for a click whose target is a text node, not an element", () => {
    const { editor, onSelectThread } = mount(new Set([OPEN]));
    const textNode = markOf(editor, OPEN).firstChild;
    if (textNode === null) {
      throw new Error("open mark has no text");
    }

    textNode.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("calls the select handler it was last given", () => {
    const { editor, onSelectThread } = mount(new Set([OPEN]));
    const replacement = vi.fn<(threadId: string) => void>();

    setCommentThreadSelectHandler(editor, replacement);
    click(markOf(editor, OPEN));

    expect(replacement).toHaveBeenCalledExactlyOnceWith(OPEN);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("does no mark work when only the selection moves", () => {
    const { editor } = mount(new Set([OPEN]));
    const query = vi.spyOn(editor.view.dom, "querySelectorAll");

    editor.commands.setTextSelection({ from: 2, to: 5 });

    expect(editor.state.selection.from).toBe(2);
    expect(query).not.toHaveBeenCalled();
  });

  it("does not read a toggled data-hidden back from the DOM as an edit", async () => {
    const { editor } = mount(new Set([OPEN]));
    const parse = vi.spyOn(ProseMirrorDOMParser.prototype, "parse");

    setOpenCommentThreads(editor, new Set([RESOLVED]));
    await mutationsDelivered();

    expect(markOf(editor, RESOLVED).hasAttribute(HIDDEN)).toBe(false);
    expect(parse).not.toHaveBeenCalled();

    markOf(editor, RESOLVED).setAttribute("data-other", "");
    await mutationsDelivered();
    expect(parse).toHaveBeenCalled();
  });
});

function mutationsDelivered(): Promise<void> {
  return new Promise((resolve) => queueMicrotask(resolve));
}
