// @vitest-environment jsdom
import { fragmentPlainText } from "@repo/document-schema/comment-anchor";
import {
  COMMENT_ANCHOR_CONTEXT_LENGTH,
  resolveTextSelector,
} from "@repo/document-schema/comment-anchor-selector";
import { createDocumentExtensions } from "@repo/document-schema/extensions";
import {
  LiveblocksSchemaName,
  liveblocksSchemaExtensions,
} from "@repo/document-schema/liveblocks";
import { CommentAnchorPlacementState } from "@repo/realtime-contract/doc-sync-internal";
import { Editor, type JSONContent } from "@tiptap/core";
import { CellSelection } from "@tiptap/pm/tables";
import { prosemirrorToYXmlFragment } from "@tiptap/y-tiptap";
import { afterEach, describe, expect, it } from "vitest";
import { Doc } from "yjs";
import { selectionTextSelector } from "../client/comment-anchor-selection";

const QUOTE = "repeated phrase";
const LEAD = "An opening paragraph long enough to fill a whole prefix.";

const editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
});

function paragraph(...content: JSONContent[]): JSONContent {
  return { type: "paragraph", content };
}

function text(value: string): JSONContent {
  return { type: "text", text: value };
}

function mention(id: string): JSONContent {
  return { type: LiveblocksSchemaName.Mention, attrs: { id } };
}

function editorWith(...content: JSONContent[]): Editor {
  const editor = new Editor({
    extensions: [
      ...createDocumentExtensions({ undoRedo: false }),
      ...liveblocksSchemaExtensions,
    ],
    content: { type: "doc", content },
  });
  editors.push(editor);
  return editor;
}

function docSyncText(editor: Editor): string {
  const fragment = new Doc().getXmlFragment("document");
  prosemirrorToYXmlFragment(editor.state.doc, fragment);
  return fragmentPlainText(fragment);
}

function positionOf(editor: Editor, needle: string, occurrence = 0): number {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    for (
      let index = node.text?.indexOf(needle) ?? -1;
      index !== -1;
      index = node.text?.indexOf(needle, index + 1) ?? -1
    ) {
      found.push(pos + index);
    }
  });
  const position = found[occurrence];
  if (position === undefined) {
    throw new Error(`no occurrence ${occurrence} of ${needle}`);
  }
  return position;
}

function mentionDocument(): Editor {
  return editorWith(
    paragraph(text(LEAD)),
    paragraph(
      text(`First ${QUOTE} for `),
      mention("user-1"),
      text(` and then the ${QUOTE} again`)
    )
  );
}

describe("selectionTextSelector (PLN-2187 T-6.1)", () => {
  it("captures a selection in doc-sync's flattened text, where inline atoms are not text", () => {
    const editor = mentionDocument();
    const from = positionOf(editor, QUOTE, 1);
    editor.commands.setTextSelection({ from, to: from + QUOTE.length });

    const selector = selectionTextSelector(editor.state);
    const flat = docSyncText(editor);

    expect(selector?.quote.exact).toBe(QUOTE);
    expect(selector?.quote.prefix).toHaveLength(COMMENT_ANCHOR_CONTEXT_LENGTH);
    expect(selector?.quote.suffix).toBe(" again");
    expect(flat.slice(selector?.position.start, selector?.position.end)).toBe(
      QUOTE
    );
    expect(selector && resolveTextSelector({ text: flat }, selector)).toEqual({
      start: selector?.position.start,
      end: selector?.position.end,
      state: CommentAnchorPlacementState.Anchored,
    });
  });

  it("joins a selection across textblocks with the block separator", () => {
    const editor = mentionDocument();
    editor.commands.setTextSelection({
      from: positionOf(editor, "whole prefix"),
      to: positionOf(editor, "First") + "First".length,
    });

    const selector = selectionTextSelector(editor.state);

    expect(selector?.quote.exact).toBe("whole prefix.\nFirst");
    expect(
      selector && resolveTextSelector({ text: docSyncText(editor) }, selector)
    ).toMatchObject({ state: CommentAnchorPlacementState.Anchored });
  });

  it("is null for a collapsed selection and for one that covers no text", () => {
    const editor = editorWith(
      paragraph(text("Above")),
      { type: "horizontalRule" },
      paragraph(text("Below"))
    );
    editor.commands.setTextSelection(positionOf(editor, "Above"));
    expect(selectionTextSelector(editor.state)).toBeNull();

    editor.commands.setNodeSelection(positionOf(editor, "Above") + 6);
    expect(editor.state.selection.empty).toBe(false);
    expect(selectionTextSelector(editor.state)).toBeNull();
  });

  it("is null for a node selection before the first textblock", () => {
    const editor = editorWith(
      { type: "horizontalRule" },
      paragraph(text("Below"))
    );
    editor.commands.setNodeSelection(0);
    expect(editor.state.selection.empty).toBe(false);

    expect(selectionTextSelector(editor.state)).toBeNull();
  });

  it("is null for a selection that spans only a block boundary", () => {
    const editor = editorWith(
      paragraph(text("First")),
      paragraph(),
      paragraph(text("Second"))
    );
    editor.commands.setTextSelection({
      from: positionOf(editor, "First") + "First".length,
      to: positionOf(editor, "Second"),
    });

    expect(editor.state.selection.empty).toBe(false);
    expect(selectionTextSelector(editor.state)).toBeNull();

    editor.commands.setTextSelection({
      from: positionOf(editor, "First") + "First".length,
      to: positionOf(editor, "First") + "First".length + 2,
    });
    expect(selectionTextSelector(editor.state)).toBeNull();
  });

  it("is null for a selection across table cells, which no single quote can cover", () => {
    const editor = editorWith(
      table(["Top left", "Top right"], ["Bottom left", "Bottom right"])
    );
    const cells = cellPositions(editor);
    const anchor = cells[0];
    const head = cells.at(-1);
    if (anchor === undefined || head === undefined) {
      throw new Error("no table cells");
    }
    editor.view.dispatch(
      editor.state.tr.setSelection(
        CellSelection.create(editor.state.doc, anchor, head)
      )
    );

    expect(editor.state.selection.ranges).toHaveLength(4);
    expect(selectionTextSelector(editor.state)).toBeNull();
  });
});

function table(...rows: string[][]): JSONContent {
  return {
    type: "table",
    content: rows.map((cells) => ({
      type: "tableRow",
      content: cells.map((cell) => ({
        type: "tableCell",
        content: [paragraph(text(cell))],
      })),
    })),
  };
}

function cellPositions(editor: Editor): number[] {
  const positions: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell") {
      positions.push(pos);
    }
  });
  return positions;
}
