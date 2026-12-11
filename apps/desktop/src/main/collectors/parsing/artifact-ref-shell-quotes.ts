import type { NormalizedToolUse } from "@repo/lib/harness/types";
import { shellCommandArgv } from "./parser-utils.js";

export type QuotedSpan = { start: number; end: number };

export function findQuotedSpans(cmd: string): QuotedSpan[] {
  const spans: QuotedSpan[] = [];
  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch !== "'" && ch !== '"') {
      i += 1;
      continue;
    }
    const start = i;
    i += 1;
    while (i < cmd.length && cmd[i] !== ch) {
      i += ch === '"' && cmd[i] === "\\" ? 2 : 1;
    }
    i = i < cmd.length ? i + 1 : cmd.length;
    spans.push({ start, end: i });
  }
  return spans;
}

export function stripQuotedContent(cmd: string, spans: QuotedSpan[]): string {
  if (spans.length === 0) {
    return cmd;
  }
  const chars = cmd.split("");
  for (const span of spans) {
    const hasClosingQuote =
      span.end - span.start >= 2 && cmd[span.end - 1] === cmd[span.start];
    const contentEnd = hasClosingQuote ? span.end - 1 : span.end;
    for (let j = span.start + 1; j < contentEnd; j++) {
      chars[j] = " ";
    }
  }
  return chars.join("");
}

export function shellQuotedSpans(
  tu: NormalizedToolUse,
  cmd: string
): QuotedSpan[] {
  const spans = findNeutralizedSpans(cmd);
  const argv = shellCommandArgv(tu);
  if (!argv) {
    return spans;
  }
  let offset = 0;
  for (let k = 0; k < argv.length; k++) {
    const element = argv[k];
    if (k > 0 && ARGV_NEUTRALIZE_RE.test(element)) {
      spans.push({ start: offset - 1, end: offset + element.length });
    }
    offset += element.length + 1;
  }
  return spans;
}

const ARGV_NEUTRALIZE_RE = /[\s;|&]/;

export function matchOutsideQuotes(
  cmd: string,
  re: RegExp,
  spans: QuotedSpan[]
): RegExpMatchArray | null {
  if (spans.length === 0) {
    for (const m of cmd.matchAll(re)) {
      if (m.index !== undefined) {
        return m;
      }
    }
    return null;
  }
  const mask = new Uint8Array(cmd.length);
  for (const s of spans) {
    mask.fill(1, s.start, Math.min(s.end, cmd.length));
  }
  for (const m of cmd.matchAll(re)) {
    if (m.index !== undefined && !mask[m.index]) {
      return m;
    }
  }
  return null;
}

export function findNeutralizedSpans(cmd: string): QuotedSpan[] {
  const heredocs = findHeredocSpans(cmd);
  return [...findQuotedSpansOutsideHeredocs(cmd, heredocs), ...heredocs];
}

export function stripNeutralizedContent(cmd: string): string {
  return stripQuotedContent(cmd, findNeutralizedSpans(cmd));
}

export function findHeredocSpans(cmd: string): QuotedSpan[] {
  const spans: QuotedSpan[] = [];
  const inert = inertOpenerMask(cmd);
  let lineStart = 0;
  while (lineStart < cmd.length) {
    const lineEnd = lineEndIndex(cmd, lineStart);
    const delimiters =
      lineEnd === cmd.length
        ? []
        : heredocDelimitersOnLine(cmd, lineStart, lineEnd, inert);
    if (delimiters.length === 0) {
      lineStart = lineEnd + 1;
      continue;
    }
    let bodyStart = lineEnd;
    for (const delimiter of delimiters) {
      const closed = findHeredocTerminator(cmd, bodyStart + 1, delimiter);
      spans.push({ start: bodyStart, end: closed.bodyEnd });
      if (closed.terminatorLineEnd === null) {
        return spans;
      }
      bodyStart = closed.terminatorLineEnd;
    }
    lineStart = bodyStart + 1;
  }
  return spans;
}

type HeredocDelimiter = { word: string; stripTabs: boolean };

type HeredocTerminator = { bodyEnd: number; terminatorLineEnd: number | null };

function lineEndIndex(cmd: string, from: number): number {
  const newline = cmd.indexOf("\n", from);
  return newline === -1 ? cmd.length : newline;
}

function findHeredocTerminator(
  cmd: string,
  searchStart: number,
  delimiter: HeredocDelimiter
): HeredocTerminator {
  let lineStart = searchStart;
  while (lineStart <= cmd.length) {
    const lineEnd = lineEndIndex(cmd, lineStart);
    const text = cmd.slice(lineStart, lineEnd).replace(TRAILING_CR_RE, "");
    const candidate = delimiter.stripTabs
      ? text.replace(LEADING_TABS_RE, "")
      : text;
    if (candidate === delimiter.word) {
      return {
        bodyEnd: lineStart,
        terminatorLineEnd: lineEnd === cmd.length ? null : lineEnd,
      };
    }
    if (lineEnd === cmd.length) {
      break;
    }
    lineStart = lineEnd + 1;
  }
  return { bodyEnd: cmd.length, terminatorLineEnd: null };
}

function heredocDelimitersOnLine(
  cmd: string,
  lineStart: number,
  lineEnd: number,
  inert: Uint8Array
): HeredocDelimiter[] {
  const delimiters: HeredocDelimiter[] = [];
  for (let i = lineStart; i + 1 < lineEnd; i++) {
    if (!(cmd[i] === "<" && cmd[i + 1] === "<")) {
      continue;
    }
    if (inert[i]) {
      continue;
    }
    if (cmd[i - 1] === "<" || cmd[i + 2] === "<") {
      continue;
    }
    const parsed = parseHeredocDelimiter(cmd, i + 2, lineEnd);
    if (parsed) {
      delimiters.push(parsed.delimiter);
      i = parsed.end - 1;
    }
  }
  return delimiters;
}

function inertOpenerMask(cmd: string): Uint8Array {
  const mask = new Uint8Array(cmd.length);
  for (const span of findQuotedSpans(cmd)) {
    mask.fill(1, span.start, Math.min(span.end, cmd.length));
  }
  let i = 0;
  while (i < cmd.length) {
    if (mask[i]) {
      i += 1;
      continue;
    }
    if (cmd[i] === "$" && cmd[i + 1] === "(" && cmd[i + 2] === "(") {
      const end = arithmeticExpansionEnd(cmd, i + 3);
      mask.fill(1, i, Math.min(end, cmd.length));
      i = end;
      continue;
    }
    if (cmd[i] === "#" && (i === 0 || WHITESPACE_RE.test(cmd[i - 1]))) {
      const end = lineEndIndex(cmd, i);
      mask.fill(1, i, Math.min(end, cmd.length));
      i = end;
      continue;
    }
    i += 1;
  }
  return mask;
}

function arithmeticExpansionEnd(cmd: string, from: number): number {
  let depth = 1;
  for (let i = from; i + 1 < cmd.length; i++) {
    if (cmd[i] === "(" && cmd[i + 1] === "(") {
      depth += 1;
      i += 1;
      continue;
    }
    if (cmd[i] === ")" && cmd[i + 1] === ")") {
      depth -= 1;
      if (depth === 0) {
        return i + 2;
      }
      i += 1;
    }
  }
  return cmd.length;
}

function parseHeredocDelimiter(
  cmd: string,
  start: number,
  lineEnd: number
): { delimiter: HeredocDelimiter; end: number } | null {
  let i = start;
  const stripTabs = cmd[i] === "-";
  if (stripTabs) {
    i += 1;
  }
  while (i < lineEnd && (cmd[i] === " " || cmd[i] === "\t")) {
    i += 1;
  }
  const word = readHeredocDelimiterWord(cmd, i, lineEnd);
  if (!word || word.text.length === 0) {
    return null;
  }
  if (!word.quoted && NUMERIC_WORD_RE.test(word.text)) {
    return null;
  }
  return { delimiter: { word: word.text, stripTabs }, end: word.end };
}

const HEREDOC_DELIMITER_STOP_RE = /[\s;&|<>()`]/;
const NUMERIC_WORD_RE = /^\d+$/;
const WHITESPACE_RE = /\s/;
const LEADING_TABS_RE = /^\t+/;
const TRAILING_CR_RE = /\r$/;

function findQuotedSpansOutsideHeredocs(
  cmd: string,
  bodies: readonly QuotedSpan[]
): QuotedSpan[] {
  if (bodies.length === 0) {
    return findQuotedSpans(cmd);
  }
  return findQuotedSpans(stripQuotedContent(cmd, [...bodies]));
}

function readHeredocDelimiterWord(
  cmd: string,
  start: number,
  lineEnd: number
): { text: string; quoted: boolean; end: number } | null {
  let i = start;
  let text = "";
  let quoted = false;
  while (i < lineEnd) {
    const ch = cmd[i];
    if (ch === "'" || ch === '"') {
      const close = cmd.indexOf(ch, i + 1);
      if (close === -1 || close >= lineEnd) {
        return null;
      }
      text += cmd.slice(i + 1, close);
      quoted = true;
      i = close + 1;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      if (i >= lineEnd) {
        break;
      }
      text += cmd[i];
      i += 1;
      continue;
    }
    if (HEREDOC_DELIMITER_STOP_RE.test(ch)) {
      break;
    }
    text += ch;
    i += 1;
  }
  return { text, quoted, end: i };
}
