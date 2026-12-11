import {
  FLAT_TEXT_BLOCK_SEPARATOR,
  flattenTextBlocks,
} from "@repo/document-schema/comment-anchor-flatten";
import {
  type TextSelector,
  textSelectorAt,
} from "@repo/document-schema/comment-anchor-selector";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";

export function selectionTextSelector(
  state: EditorState
): Required<TextSelector> | null {
  if (state.selection.ranges.length > 1) {
    return null;
  }
  const { from, to } = state.selection;
  const blocks = collectTextblocks(state.doc);
  const { text, blockStarts } = flattenTextBlocks(
    blocks.map((block) => block.text)
  );
  const startIndex = blocks.findIndex(
    (block) => blockContentEnd(block) >= from
  );
  const endIndex = lastIndexWhere(blocks, (block) => block.contentStart <= to);
  const startBlock = blocks[startIndex];
  const endBlock = blocks[endIndex];
  if (!(startBlock && endBlock)) {
    return null;
  }
  const start = (blockStarts[startIndex] ?? 0) + textBefore(startBlock, from);
  const end = (blockStarts[endIndex] ?? 0) + textBefore(endBlock, to);
  return coversText(text.slice(start, end))
    ? textSelectorAt(text, { start, end })
    : null;
}

type Textblock = {
  node: ProseMirrorNode;
  contentStart: number;
  text: string;
};

function collectTextblocks(doc: ProseMirrorNode): Textblock[] {
  const blocks: Textblock[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) {
      return true;
    }
    const text = node.children.map((child) => child.text ?? "").join("");
    blocks.push({ node, contentStart: pos + 1, text });
    return false;
  });
  return blocks;
}

function lastIndexWhere<T>(items: readonly T[], test: (item: T) => boolean) {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item !== undefined && test(item)) {
      return index;
    }
  }
  return -1;
}

function blockContentEnd(block: Textblock): number {
  return block.contentStart + block.node.content.size;
}

function textBefore(block: Textblock, pos: number): number {
  let count = 0;
  let childStart = block.contentStart;
  for (const child of block.node.children) {
    if (child.isText && childStart < pos) {
      count += Math.min(child.nodeSize, pos - childStart);
    }
    childStart += child.nodeSize;
  }
  return count;
}

function coversText(range: string): boolean {
  return range.replaceAll(FLAT_TEXT_BLOCK_SEPARATOR, "").length > 0;
}
