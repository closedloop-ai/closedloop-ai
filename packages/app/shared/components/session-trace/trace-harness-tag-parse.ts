import {
  COMMAND_ARGS_TAG,
  COMMAND_MESSAGE_TAG,
  findSlashCommandInvocations,
  isNamedSlashCommandInvocation,
  normalizeSlashCommandName,
} from "@repo/lib/harness/claude/slash-command-invocation";

export type TracePart =
  | { kind: "md"; id: number; text: string }
  | { kind: "tag"; id: number; name: string; inner: string }
  | {
      kind: "command";
      id: number;
      name: string;
      message: string | null;
      args: string | null;
    };

type TraceRange = { start: number; end: number };

type TraceBlock = TraceRange & { part: TracePart };

const HARNESS_TAG = /<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)>([\s\S]*?)<\/\1>/g;

const UNTERMINATED_HARNESS_TAG = /<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)>([\s\S]*)$/;

const FENCE = /```[\s\S]*?```/g;

const INLINE_CODE = /`[^`\n]*`/g;

const HARNESS_TAG_LABELS: Readonly<Record<string, string>> = {
  "local-command-stdout": "Command output",
  "local-command-stderr": "Command error output",
  "local-command-caveat": "Caveat",
  "command-name": "Command",
  "command-message": "Command message",
  "command-args": "Command arguments",
  "system-reminder": "System reminder",
};

export function harnessTagLabel(name: string): string {
  return HARNESS_TAG_LABELS[name] ?? name;
}

function collectRanges(text: string, pattern: RegExp): TraceRange[] {
  const ranges: TraceRange[] = [];
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    ranges.push({ start, end: start + match[0].length });
  }
  return ranges;
}

function isInsideAny(
  ranges: readonly TraceRange[],
  start: number,
  end: number
): boolean {
  return ranges.some((range) => start >= range.start && end <= range.end);
}

function pushMarkdownPart(parts: TracePart[], id: number, text: string): void {
  if (text.trim().length === 0) {
    return;
  }
  parts.push({ kind: "md", id, text });
}

export function parseTraceParts(text: string): TracePart[] {
  const protectedRanges = [
    ...collectRanges(text, FENCE),
    ...collectRanges(text, INLINE_CODE),
  ];
  const commandBlocks = collectCommandBlocks(text, protectedRanges);
  const blocks = [
    ...commandBlocks,
    ...collectTagBlocks(text, protectedRanges, commandBlocks),
  ].sort((a, b) => a.start - b.start);

  const parts: TracePart[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start < cursor) {
      continue;
    }
    pushMarkdownPart(parts, cursor, text.slice(cursor, block.start));
    parts.push(block.part);
    cursor = block.end;
  }
  cursor = foldUnterminatedTag(parts, text, cursor, protectedRanges);
  pushMarkdownPart(parts, cursor, text.slice(cursor));
  return parts;
}

function collectCommandBlocks(
  text: string,
  protectedRanges: readonly TraceRange[]
): TraceBlock[] {
  const blocks: TraceBlock[] = [];
  for (const invocation of findSlashCommandInvocations(text)) {
    if (
      !isNamedSlashCommandInvocation(invocation) ||
      isInsideAny(protectedRanges, invocation.start, invocation.end)
    ) {
      continue;
    }
    blocks.push({
      start: invocation.start,
      end: invocation.end,
      part: {
        kind: "command",
        id: invocation.start,
        name: invocation.name,
        message: invocation.message,
        args: invocation.args,
      },
    });
  }
  return blocks;
}

function collectTagBlocks(
  text: string,
  protectedRanges: readonly TraceRange[],
  commandBlocks: readonly TraceBlock[]
): TraceBlock[] {
  const blocks: TraceBlock[] = [];
  for (const match of text.matchAll(HARNESS_TAG)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (
      isInsideAny(protectedRanges, start, end) ||
      isInsideAny(commandBlocks, start, end)
    ) {
      continue;
    }
    blocks.push({
      start,
      end,
      part: { kind: "tag", id: start, name: match[1], inner: match[2].trim() },
    });
  }
  return blocks;
}

function foldUnterminatedTag(
  parts: TracePart[],
  text: string,
  cursor: number,
  protectedRanges: readonly TraceRange[]
): number {
  const tail = text.slice(cursor);
  const match = UNTERMINATED_HARNESS_TAG.exec(tail);
  if (!match) {
    return cursor;
  }
  const start = cursor + (match.index ?? 0);
  if (isInsideAny(protectedRanges, start, text.length)) {
    return cursor;
  }
  pushMarkdownPart(parts, cursor, text.slice(cursor, start));
  parts.push({
    kind: "tag",
    id: start,
    name: match[1],
    inner: match[2].trim(),
  });
  return text.length;
}

export const INLINE_ARGS_MAX_LENGTH = 32;

const COMMAND_DETAIL_LABELS: Readonly<Record<string, string>> = {
  [COMMAND_MESSAGE_TAG]: "Message",
  [COMMAND_ARGS_TAG]: "Arguments",
};

export function collectCommandDetails(
  name: string,
  message: string | null,
  args: string | null
): { label: string; value: string }[] {
  const details: { label: string; value: string }[] = [];
  if (message && normalizeSlashCommandName(message) !== name) {
    details.push({
      label: COMMAND_DETAIL_LABELS[COMMAND_MESSAGE_TAG],
      value: message,
    });
  }
  if (args && args.length > INLINE_ARGS_MAX_LENGTH) {
    details.push({
      label: COMMAND_DETAIL_LABELS[COMMAND_ARGS_TAG],
      value: args,
    });
  }
  return details;
}

export function containsHarnessTag(text: string): boolean {
  return parseTraceParts(text).some((part) => part.kind !== "md");
}
