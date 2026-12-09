import type { AnyExtension, Node } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table } from "@tiptap/extension-table";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { TableRow } from "@tiptap/extension-table-row";
import { Markdown, type MarkdownExtensionOptions } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { InlineImageNode } from "./inline-image";
import { isAllowedLinkUri } from "./link-uri-policy";
import { LiveblocksSchemaName } from "./liveblocks";
import { MermaidNode } from "./mermaid";

export type DocumentExtensionsOptions = {
  mermaidNode?: Node;
  inlineImageNode?: Node;
  undoRedo?: boolean;
  marked?: MarkdownExtensionOptions["marked"];
  commentMarks?: boolean;
};

export function createDocumentExtensions({
  mermaidNode = MermaidNode,
  inlineImageNode = InlineImageNode,
  undoRedo = true,
  marked,
  commentMarks = false,
}: DocumentExtensionsOptions = {}) {
  assertNodeName(mermaidNode, MermaidNode.name);
  assertNodeName(inlineImageNode, InlineImageNode.name);
  return [
    commentAnchorableStarterKit(commentMarks).configure({
      heading: {
        levels: [1, 2, 3],
      },
      codeBlock: {
        languageClassPrefix: "language-",
      },
      ...(!undoRedo && { undoRedo: false }),
      link: {
        protocols: ["http", "https", "mailto"],
        isAllowedUri: (url, { defaultValidate }) =>
          isAllowedLinkUri(url, defaultValidate),
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          target: "_blank",
        },
      },
    }),
    Markdown.configure({
      marked,
      markedOptions: {
        gfm: true,
      },
    }),
    mermaidNode,
    inlineImageNode,
    Table.configure({
      resizable: true,
    }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem,
  ];
}

function commentAnchorableStarterKit(commentMarks: boolean) {
  return StarterKit.extend({
    addExtensions() {
      const extensions: AnyExtension[] = this.parent?.() ?? [];
      const kitMarks = extensions
        .filter((extension) => extension.type === "mark")
        .map((extension) => extension.name)
        .join(" ");
      return extensions.map((extension) => {
        if (extension.name === "code") {
          return extension.extend({ excludes: kitMarks });
        }
        if (extension.name === "codeBlock") {
          return extension.extend({
            marks: commentMarks ? LiveblocksSchemaName.CommentMark : "",
          });
        }
        return extension;
      });
    },
  });
}

function assertNodeName(node: Node, expected: string) {
  if (node.name !== expected) {
    throw new Error(
      `createDocumentExtensions expected a "${expected}" node, got "${node.name}"`
    );
  }
}
