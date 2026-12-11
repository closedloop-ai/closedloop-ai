// @vitest-environment jsdom
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import { createDocumentExtensions } from "@repo/document-schema/extensions";
import {
  LiveblocksSchemaName,
  liveblocksSchemaExtensions,
} from "@repo/document-schema/liveblocks";
import {
  applyCommentMarkToRange,
  readCommentMarks,
} from "@repo/document-schema/yjs-comment-marks";
import { Editor, getSchema, type JSONContent } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { prosemirrorJSONToYXmlFragment } from "@tiptap/y-tiptap";
import { afterEach, describe, expect, it } from "vitest";
import { Doc, type XmlFragment } from "yjs";

const THREAD = "th_1";
const QUOTE = "We're live editing@!";
const COMMENT_MARK = {
  type: LiveblocksSchemaName.CommentMark,
  attrs: { orphan: false, threadId: THREAD },
};

const extensions = [
  ...createDocumentExtensions({ undoRedo: false, commentMarks: true }),
  ...liveblocksSchemaExtensions,
];
const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  document.body.innerHTML = "";
});

function collaborate(content: JSONContent[]): {
  editor: Editor;
  fragment: XmlFragment;
} {
  const ydoc = new Doc();
  const fragment = ydoc.getXmlFragment(DOCUMENT_FRAGMENT_FIELD);
  prosemirrorJSONToYXmlFragment(
    getSchema(extensions),
    { type: "doc", content },
    fragment
  );
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      ...extensions,
      Collaboration.configure({
        document: ydoc,
        field: DOCUMENT_FRAGMENT_FIELD,
      }),
    ],
  });
  editors.push(editor);
  return { editor, fragment };
}

function paragraph(...content: JSONContent[]): JSONContent {
  return { type: "paragraph", content };
}

function text(value: string, marks?: JSONContent["marks"]): JSONContent {
  return marks
    ? { type: "text", text: value, marks }
    : { type: "text", text: value };
}

const wholeQuote = { start: 0, end: QUOTE.length };

describe("comment marks on code", () => {
  it("keeps a code block whose text a comment marks", () => {
    const { editor, fragment } = collaborate([
      { type: "codeBlock", content: [text(QUOTE)] },
    ]);

    applyCommentMarkToRange(fragment, wholeQuote, THREAD);

    expect(editor.getJSON().content?.[0]).toEqual({
      type: "codeBlock",
      attrs: { language: null },
      content: [text(QUOTE, [COMMENT_MARK])],
    });
    expect(readCommentMarks(fragment)).toEqual([
      { ...wholeQuote, threadId: THREAD, orphan: false },
    ]);
  });

  it("keeps the comment on text formatted as inline code", () => {
    const { editor, fragment } = collaborate([paragraph(text(QUOTE))]);
    applyCommentMarkToRange(fragment, wholeQuote, THREAD);

    editor
      .chain()
      .setTextSelection({ from: 1, to: 1 + QUOTE.length })
      .toggleCode()
      .run();

    expect(editor.getJSON().content?.[0]).toEqual(
      paragraph(text(QUOTE, [{ type: "code" }, COMMENT_MARK]))
    );
    expect(readCommentMarks(fragment)).toEqual([
      { ...wholeQuote, threadId: THREAD, orphan: false },
    ]);
  });

  it("keeps the comment on text turned into a code block", () => {
    const { editor, fragment } = collaborate([paragraph(text(QUOTE))]);
    applyCommentMarkToRange(fragment, wholeQuote, THREAD);

    editor.chain().setTextSelection(3).setCodeBlock().run();

    expect(editor.getJSON().content?.[0]).toEqual({
      type: "codeBlock",
      attrs: { language: null },
      content: [text(QUOTE, [COMMENT_MARK])],
    });
    expect(readCommentMarks(fragment)).toEqual([
      { ...wholeQuote, threadId: THREAD, orphan: false },
    ]);
  });
});
