import { LiveblocksCommentMark } from "@repo/document-schema/liveblocks";
import { Extension, getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { createEditorExtensions } from "./editor-extensions";

function codeBlockMarks(schema: ReturnType<typeof getSchema>): string[] {
  const codeBlock = schema.nodes.codeBlock;
  return Object.values(schema.marks)
    .filter((type) => codeBlock?.allowsMarkType(type))
    .map((type) => type.name);
}

describe("createEditorExtensions", () => {
  it("lets code blocks carry the comment mark a collaboration extension registers", () => {
    const collaboration = Extension.create({
      name: "collaboration",
      addExtensions: () => [LiveblocksCommentMark],
    });

    const schema = getSchema(
      createEditorExtensions({ collaborationExtension: collaboration })
    );

    expect(codeBlockMarks(schema)).toEqual([LiveblocksCommentMark.name]);
  });

  it("builds a plain editor, with no comment mark, whose code blocks carry no mark", () => {
    expect(codeBlockMarks(getSchema(createEditorExtensions({})))).toEqual([]);
  });
});
