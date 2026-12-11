// @vitest-environment jsdom

import { createDocumentExtensions } from "@repo/document-schema/extensions";
import {
  LiveblocksCommentMark,
  LiveblocksGroupMentionNode,
  LiveblocksMentionNode,
  liveblocksSchemaExtensions,
} from "@repo/document-schema/liveblocks";
import { type AnyExtension, getSchema } from "@tiptap/core";
import type { MarkType, NodeType, Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

/**
 * The names and specs below are what `@liveblocks/react-tiptap` 3.24.5 wrote
 * into every stored document, read from the SDK before it was removed
 * (ISS-14087). They are literals on purpose: the shared schema must keep
 * decoding those documents, so a change here is a change to stored data.
 */
const STORED_COMMENT_MARK = "liveblocksCommentMark";
const STORED_MENTION = "liveblocksMention";
const STORED_GROUP_MENTION = "liveblocksGroupMention";

const MENTION_PRIORITY = 101;

function buildSchema(extensions: AnyExtension[]): Schema {
  return getSchema([
    ...createDocumentExtensions({ undoRedo: false }),
    ...extensions,
  ]);
}

function attrsSummary(attrs: NodeType["spec"]["attrs"]) {
  return Object.entries(attrs ?? {}).map(([name, spec]) => ({
    name,
    hasDefault: "default" in spec,
    default: spec.default,
  }));
}

function nodeSummary(type: NodeType | undefined) {
  if (!type) {
    throw new Error("node type missing from schema");
  }
  const { atom, attrs, group, inline, selectable } = type.spec;
  return { atom, attrs: attrsSummary(attrs), group, inline, selectable };
}

function markSummary(type: MarkType | undefined) {
  if (!type) {
    throw new Error("mark type missing from schema");
  }
  const { attrs, excludes, inclusive } = type.spec;
  return { attrs: attrsSummary(attrs), excludes, inclusive };
}

function addedNames(schema: Schema, base: Schema) {
  return {
    marks: Object.keys(schema.marks).filter((name) => !(name in base.marks)),
    nodes: Object.keys(schema.nodes).filter((name) => !(name in base.nodes)),
  };
}

const inlineAtom = {
  atom: true,
  group: "inline",
  inline: true,
  selectable: true,
};

describe("shared schema keeps the stored Liveblocks names", () => {
  it("adds exactly the stored mark and node names", () => {
    const base = buildSchema([]);
    const shared = buildSchema(liveblocksSchemaExtensions);

    expect(addedNames(shared, base)).toEqual({
      marks: [STORED_COMMENT_MARK],
      nodes: [STORED_MENTION, STORED_GROUP_MENTION],
    });
  });

  it("defines the mention node with the stored spec", () => {
    const shared = buildSchema(liveblocksSchemaExtensions);

    expect(nodeSummary(shared.nodes[STORED_MENTION])).toEqual({
      ...inlineAtom,
      attrs: [
        { name: "id", hasDefault: true, default: null },
        { name: "notificationId", hasDefault: true, default: null },
      ],
    });
  });

  it("defines the group mention node with the stored spec", () => {
    const shared = buildSchema(liveblocksSchemaExtensions);

    expect(nodeSummary(shared.nodes[STORED_GROUP_MENTION])).toEqual({
      ...inlineAtom,
      attrs: [
        { name: "id", hasDefault: true, default: null },
        { name: "userIds", hasDefault: true, default: undefined },
        { name: "notificationId", hasDefault: true, default: null },
      ],
    });
  });

  it("defines the comment mark with the stored spec", () => {
    const shared = buildSchema(liveblocksSchemaExtensions);

    expect(markSummary(shared.marks[STORED_COMMENT_MARK])).toEqual({
      attrs: [
        { name: "orphan", hasDefault: true, default: false },
        { name: "threadId", hasDefault: true, default: "" },
      ],
      excludes: "",
      inclusive: false,
    });
  });

  // Extension priority and keepOnSplit never reach the built schema spec.
  it("keeps the mention priority and the comment mark's keepOnSplit", () => {
    expect(LiveblocksMentionNode.config.priority).toBe(MENTION_PRIORITY);
    expect(LiveblocksGroupMentionNode.config.priority).toBe(MENTION_PRIORITY);
    expect(LiveblocksCommentMark.config.keepOnSplit).toBe(true);
  });
});
