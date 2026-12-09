import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { createDocumentExtensions } from "../extensions";
import { InlineImageNode } from "../inline-image";
import {
  LiveblocksSchemaName,
  liveblocksSchemaExtensions,
} from "../liveblocks";
import { MermaidNode } from "../mermaid";

const commentSchema = getSchema([
  ...createDocumentExtensions({ commentMarks: true }),
  ...liveblocksSchemaExtensions,
]);

describe("createDocumentExtensions", () => {
  it("rejects a mermaid substitute with another name", () => {
    expect(() =>
      createDocumentExtensions({
        mermaidNode: MermaidNode.extend({ name: "diagram" }),
      })
    ).toThrow(
      `createDocumentExtensions expected a "${MermaidNode.name}" node, got "diagram"`
    );
  });

  it("rejects an inline image substitute with another name", () => {
    expect(() =>
      createDocumentExtensions({
        inlineImageNode: InlineImageNode.extend({ name: "picture" }),
      })
    ).toThrow(
      `createDocumentExtensions expected a "${InlineImageNode.name}" node, got "picture"`
    );
  });

  it("accepts substitutes that keep the base names", () => {
    const mermaidNode = MermaidNode.extend({});
    const inlineImageNode = InlineImageNode.extend({});

    const extensions = createDocumentExtensions({
      mermaidNode,
      inlineImageNode,
    });

    expect(extensions).toContain(mermaidNode);
    expect(extensions).toContain(inlineImageNode);
  });
});

describe("comment marks on code", () => {
  it("lets inline code carry a comment mark and no other mark", () => {
    const code = commentSchema.marks.code;
    const allowed = Object.values(commentSchema.marks)
      .filter((type) => !code?.excludes(type))
      .map((type) => type.name);

    expect(allowed).toEqual([LiveblocksSchemaName.CommentMark]);
  });

  it("lets a code block carry a comment mark and no other mark", () => {
    const codeBlock = commentSchema.nodes.codeBlock;
    const allowed = Object.values(commentSchema.marks)
      .filter((type) => codeBlock?.allowsMarkType(type))
      .map((type) => type.name);

    expect(allowed).toEqual([LiveblocksSchemaName.CommentMark]);
  });

  it("lets every textblock carry a comment mark", () => {
    const comment = commentSchema.mark(LiveblocksSchemaName.CommentMark).type;
    const refusing = Object.values(commentSchema.nodes)
      .filter((type) => type.isTextblock && !type.allowsMarkType(comment))
      .map((type) => type.name);

    expect(refusing).toEqual([]);
  });

  it("builds a schema with no comment mark, whose code blocks carry no mark", () => {
    const schema = getSchema(createDocumentExtensions());
    const codeBlock = schema.nodes.codeBlock;

    expect(
      Object.values(schema.marks).filter((type) =>
        codeBlock?.allowsMarkType(type)
      )
    ).toEqual([]);
  });

  it("keeps StarterKit's node order and mark rank", () => {
    const schema = getSchema(createDocumentExtensions());
    const stock = getSchema([StarterKit]);
    const stockNodes = new Set(Object.keys(stock.nodes));

    expect(Object.keys(schema.marks)).toEqual(Object.keys(stock.marks));
    expect(
      Object.keys(schema.nodes).filter((name) => stockNodes.has(name))
    ).toEqual([...stockNodes]);
  });
});
