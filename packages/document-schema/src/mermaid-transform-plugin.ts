import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";

export const MermaidTransformPlugin = new Plugin({
  key: new PluginKey("mermaidTransform"),

  appendTransaction(transactions, _oldState, newState) {
    const docChanged = transactions.some(
      (transaction) => transaction.docChanged
    );
    if (!docChanged) {
      return null;
    }

    const replacements: Array<{
      pos: number;
      nodeSize: number;
      content: string;
    }> = [];

    newState.doc.descendants((node: ProseMirrorNode, pos: number) => {
      if (node.type.name === "codeBlock" && node.attrs.language === "mermaid") {
        replacements.push({
          pos,
          nodeSize: node.nodeSize,
          content: node.textContent,
        });
      }
      return true;
    });

    if (replacements.length === 0) {
      return null;
    }

    const tr = newState.tr;
    const mermaidType = newState.schema.nodes.mermaid;

    if (!mermaidType) {
      return null;
    }

    for (let i = replacements.length - 1; i >= 0; i--) {
      const { pos, nodeSize, content } = replacements[i];
      const mermaidNode = mermaidType.create({ content });
      tr.replaceRangeWith(pos, pos + nodeSize, mermaidNode);
    }

    return tr;
  },
});
