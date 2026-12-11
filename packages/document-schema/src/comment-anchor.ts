import { getSchema } from "@tiptap/core";
// biome-ignore lint/performance/noNamespaceImport: lib0 modules are designed for namespace import
import * as buf from "lib0/buffer";
// biome-ignore lint/performance/noNamespaceImport: lib0 modules are designed for namespace import
import * as sha256 from "lib0/hash/sha256";
import { XmlElement, type XmlFragment, type XmlHook, XmlText } from "yjs";
import { z } from "zod";
import { type FlatText, flattenTextBlocks } from "./comment-anchor-flatten";
import { createDocumentExtensions } from "./extensions";
import { LiveblocksSchemaName } from "./liveblocks";

export type AnchorMatch = {
  block: XmlElement;
  textNodes: XmlText[];
  offset: number;
};

export type AnchorLocation =
  | { kind: typeof AnchorKind.Unique; match: AnchorMatch }
  | { kind: typeof AnchorKind.NotFound }
  | { kind: typeof AnchorKind.Ambiguous; matchCount: number };

export const hashOfJSON = (json: unknown): string => {
  const digest = sha256.digest(buf.encodeAny(json));
  return buf.toBase64(convolute(digest));
};

export function locateAnchor(
  fragment: XmlFragment,
  anchorText: string
): AnchorLocation {
  const { matchCount, match } = searchFragment(fragment, anchorText);
  if (matchCount === 0 || match === null) {
    return { kind: AnchorKind.NotFound };
  }
  if (matchCount > 1) {
    return { kind: AnchorKind.Ambiguous, matchCount };
  }
  return { kind: AnchorKind.Unique, match };
}

export function applyCommentMark(
  match: AnchorMatch,
  anchorText: string,
  threadId: string
): void {
  const { key: attrKey, value: markValue } = commentMarkAttribute(threadId);
  const { textNodes, offset: matchStart } = match;
  const matchEnd = matchStart + anchorText.length;
  let cumulativeOffset = 0;

  for (const node of textNodes) {
    const nodeLen = node.length;
    const nodeStart = cumulativeOffset;
    const nodeEnd = cumulativeOffset + nodeLen;

    if (nodeEnd > matchStart && nodeStart < matchEnd) {
      const localStart = Math.max(0, matchStart - cumulativeOffset);
      const localLen =
        Math.min(nodeLen, matchEnd - cumulativeOffset) - localStart;
      node.format(localStart, localLen, { [attrKey]: markValue });
    }

    cumulativeOffset += nodeLen;
  }
}

export function fragmentPlainText(fragment: XmlFragment): string {
  return collectTextRuns(fragment).text;
}

export type CommentMarkAttrs = { orphan: boolean; threadId: string };

export function commentMarkAttribute(
  threadId: string,
  orphan = false
): { key: string; value: CommentMarkAttrs } {
  const value = { orphan, threadId };
  const markJson = { type: LiveblocksSchemaName.CommentMark, attrs: value };
  return {
    key: `${LiveblocksSchemaName.CommentMark}--${hashOfJSON(markJson)}`,
    value,
  };
}

export function readCommentMarkAttribute(
  key: string,
  value: unknown
): CommentMarkAttrs | null {
  if (
    key !== LiveblocksSchemaName.CommentMark &&
    !key.startsWith(`${LiveblocksSchemaName.CommentMark}--`)
  ) {
    return null;
  }
  const parsed = commentMarkAttrsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function convolute(digest: Uint8Array): Uint8Array {
  const N = 6;
  for (let i = N; i < digest.length; i++) {
    // biome-ignore lint/suspicious/noBitwiseOperators: Required to match y-prosemirror hash algorithm exactly
    digest[i % N] = (digest[i % N] as number) ^ (digest[i] as number);
  }
  return digest.slice(0, N);
}

type SearchResult = {
  matchCount: number;
  match: AnchorMatch | null;
};

function searchFragment(frag: XmlFragment, anchorText: string): SearchResult {
  let matchCount = 0;
  let match: AnchorMatch | null = null;

  for (const { block, textNodes } of collectLeafBlocks(frag)) {
    const result = countOccurrencesInBlock(textNodes, anchorText);
    matchCount += result.count;
    if (result.count >= 1 && match === null) {
      match = { block, textNodes, offset: result.firstOffset };
    }
  }

  return { matchCount, match };
}

type LeafBlock = {
  block: XmlElement;
  textNodes: XmlText[];
};

function collectLeafBlocks(frag: XmlFragment): LeafBlock[] {
  const blocks: LeafBlock[] = [];
  collectLeafBlocksFromChildren(frag.toArray(), blocks);
  return blocks;
}

function collectLeafBlocksFromChildren(
  children: (XmlElement | XmlText | XmlHook)[],
  blocks: LeafBlock[]
): void {
  for (const child of children) {
    if (!(child instanceof XmlElement)) {
      continue;
    }

    const grandChildren = child.toArray();
    const textNodes = grandChildren.filter(
      (n): n is XmlText => n instanceof XmlText
    );

    if (textNodes.length > 0 || documentTextblockNames().has(child.nodeName)) {
      blocks.push({ block: child, textNodes });
    } else {
      collectLeafBlocksFromChildren(grandChildren, blocks);
    }
  }
}

type BlockOccurrenceResult = {
  count: number;
  firstOffset: number;
};

function countOccurrencesInBlock(
  textNodes: XmlText[],
  anchorText: string
): BlockOccurrenceResult {
  const plainText = textNodes.map(getNodePlainText).join("");
  let count = 0;
  let firstOffset = -1;
  let searchStart = 0;

  while (searchStart <= plainText.length - anchorText.length) {
    const idx = plainText.indexOf(anchorText, searchStart);
    if (idx === -1) {
      break;
    }
    count++;
    if (firstOffset === -1) {
      firstOffset = idx;
    }
    searchStart = idx + anchorText.length;
  }

  return { count, firstOffset };
}

function getNodePlainText(node: XmlText): string {
  return node
    .toDelta()
    .map((op: { insert: string }) => op.insert)
    .join("");
}

export const AnchorKind = {
  Unique: "unique",
  NotFound: "not_found",
  Ambiguous: "ambiguous",
} as const;
export type AnchorKind = (typeof AnchorKind)[keyof typeof AnchorKind];

const commentMarkAttrsSchema = z.object({
  orphan: z.boolean().default(false),
  threadId: z.string().min(1),
});

export type TextRun = {
  node: XmlText;
  nodeOffset: number;
  start: number;
  text: string;
  attributes: Record<string, unknown>;
};

type DeltaOp = { insert: string; attributes?: Record<string, unknown> };

export function collectTextRuns(
  fragment: XmlFragment
): FlatText & { runs: TextRun[] } {
  const blocks = collectLeafBlocks(fragment).map(({ textNodes }) => {
    const runs: TextRun[] = [];
    let text = "";
    for (const node of textNodes) {
      let nodeOffset = 0;
      for (const op of node.toDelta() as DeltaOp[]) {
        runs.push({
          node,
          nodeOffset,
          start: text.length,
          text: op.insert,
          attributes: op.attributes ?? {},
        });
        nodeOffset += op.insert.length;
        text += op.insert;
      }
    }
    return { runs, text };
  });
  const flat = flattenTextBlocks(blocks.map(({ text }) => text));
  const runs = blocks.flatMap((block, index) => {
    const blockStart = flat.blockStarts[index] ?? 0;
    return block.runs.map((run) => ({ ...run, start: blockStart + run.start }));
  });
  return { ...flat, runs };
}

export type DocumentTextSnapshot = {
  text: string;
  marks: Array<{ text: string; types: string[] }>;
};

export function documentTextSnapshot(
  fragment: XmlFragment
): DocumentTextSnapshot {
  const { text, runs } = collectTextRuns(fragment);
  return {
    text,
    marks: runs.map((run) => ({
      text: run.text,
      types: Object.keys(run.attributes),
    })),
  };
}

let textblockNames: ReadonlySet<string> | undefined;

function documentTextblockNames(): ReadonlySet<string> {
  textblockNames ??= new Set(
    Object.values(
      getSchema(createDocumentExtensions({ undoRedo: false })).nodes
    )
      .filter((type) => type.isTextblock)
      .map((type) => type.name)
  );
  return textblockNames;
}
