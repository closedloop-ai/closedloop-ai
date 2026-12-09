import { posix } from "node:path";
import {
  SegmentKind as Kind,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";
import { references } from "./segment-prompts.ts";
import { capturedPath } from "./segment-shell.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import { decode, object, str } from "./transcript-fields.ts";

export function savedFilePath(
  path: string | undefined,
  content: string | undefined,
  value: unknown,
  cwd?: string
): string | undefined {
  const receipt = object(value);
  const saved = capturedPath(str(receipt.filePath ?? receipt.path), cwd);
  if (
    !(path && path === saved && content && content === receipt.content) ||
    receipt.userModified ||
    receipt.noOp ||
    receipt.changed === false ||
    receipt.success === false
  ) {
    return;
  }
  if (
    receipt.type === "create" &&
    receipt.originalFile === null &&
    Array.isArray(receipt.structuredPatch) &&
    receipt.structuredPatch.length === 0
  ) {
    return path;
  }
  if (
    receipt.type === "update" &&
    str(receipt.originalFile) !== undefined &&
    receipt.originalFile !== content
  ) {
    return path;
  }
}

export function paidNarration(
  value: string,
  line: number,
  turn: number
): SegmentEvent | undefined {
  if (!value || value.length > narrationLimit) {
    return;
  }
  const targets = references(value);
  const reported = reportCue.test(value);
  if (
    targets.length === 1 &&
    (reported || statusCue.test(value)) &&
    !reportUncertainty.test(value)
  ) {
    return {
      kind: Kind.PaidReport,
      targets,
      line,
      callTurn: turn,
      verified: reported ? true : undefined,
    };
  }
  if (
    value.length <= preambleLimit &&
    !targets.length &&
    preambleCue.test(value) &&
    !preambleContent.test(value) &&
    !references(value, true).length
  ) {
    return { kind: Kind.WritePreamble, targets: [], line, callTurn: turn };
  }
}

export function statusRead(
  segments: readonly ShellSegment[]
): string | undefined {
  const bindings = new Map<string, string>();
  const paths = new Set<string>();
  for (const { words, cwd } of segments) {
    const program = words[0] ?? "";
    const binding = assignment.exec(program);
    if (words.length === 1 && binding?.[1] && binding[2] && !paths.size) {
      bindings.set(binding[1], binding[2]);
      continue;
    }
    if (program === "cd") {
      continue;
    }
    if (!readers.has(program) || words.some((word) => shellMeta.test(word))) {
      return;
    }
    const operand = words.at(-1) ?? "";
    if (!statusFile.test(posix.basename(operand))) {
      if (program !== "head" && program !== "tail") {
        return;
      }
      continue;
    }
    const expanded = expandStatusOperand(operand, bindings);
    const path = capturedPath(expanded, cwd);
    if (!path) {
      return;
    }
    paths.add(path);
  }
  const path = unique(paths);
  if (path) {
    return unique(posix.dirname(path).split("/").filter(isIssue));
  }
}

function expandStatusOperand(
  operand: string,
  bindings: ReadonlyMap<string, string>
): string | undefined {
  const variable = statusVariable.exec(operand);
  if (!variable) {
    return operand;
  }
  const name = variable[1] ?? variable[2] ?? "";
  const prefix = bindings.get(name);
  if (prefix) {
    return prefix + operand.slice(variable[0].length);
  }
}

export function literalTicketBatch(command: string): string[] {
  const { item, list, read } = ticketLoop.exec(command.trim())?.groups ?? {};
  if (!(item && list && read && readsTicketSession(read, item))) {
    return [];
  }
  const targets = list
    .trim()
    .split(space)
    .map((value) => ticketScope(value.replace(quotes, "")));
  if (
    targets.length > 1 &&
    targets.length <= maxBatch &&
    new Set(targets).size === targets.length &&
    targets.every(isIssue)
  ) {
    return targets;
  }
  return [];
}

export function returnedTicketBatch(
  body: string,
  inputs: readonly string[]
): boolean {
  const lines = body.trim().split(linesSeparator);
  return (
    lines.length === inputs.length &&
    lines.every((line, index) => {
      const record = object(decode(line));
      const identities = Object.values(record)
        .map((value) => ticketScope(str(value) ?? ""))
        .filter(isIssue);
      return unique(identities) === inputs[index];
    })
  );
}

function readsTicketSession(read: string, item: string): boolean {
  const segments = shellSegments(read);
  const words = segments[0]?.words ?? [];
  const path = words.at(-1) ?? "";
  const variable = path.split("/").at(-2);
  return (
    segments.length === 1 &&
    words[0] === "jq" &&
    !words.some((word) => jqNoInput.test(word)) &&
    posix.basename(path) === "session.json" &&
    (variable === `$${item}` || variable === `\${${item}}`)
  );
}

function ticketScope(value: string): string {
  return value.replace(attemptSuffix, "").toUpperCase();
}

function isIssue(value: string): boolean {
  return issuePrefix.test(value);
}

const readers = new Set(["cat", "grep", "rg", "head", "tail"]);
const statusFile = /^(?:status\.(?:txt|json)|[\w.-]+\.log)$/i;
const shellMeta = /^(?:[<>]|\$\()/;
const issuePrefix = /^(?:ISS|FEA)-[1-9]\d*$/;
const assignment = /^([a-zA-Z_]\w*)=(\/[\w./-]+)$/;
const statusVariable = /^\$(?:\{([a-zA-Z_]\w*)\}|([a-zA-Z_]\w*))(?=\/)/;
const attemptSuffix = /\/[1-9]\d*$/;
const ticketLoop =
  /^for\s+(?<item>[a-zA-Z_]\w*)\s+in\s+(?<list>[^;\n]+)\s*;\s*do\s+(?<read>jq\s+[\s\S]+?)(?:;|\r?\n)\s*done$/;
const jqNoInput = /^-[a-zA-Z]*n[a-zA-Z]*$|^-{2}null-input$/;
const linesSeparator = /\r?\n/;
const space = /\s+/;
const quotes = /^['"]|['"]$/g;
const maxBatch = 30;
const narrationLimit = 10_000;
const preambleLimit = 180;
const preambleCue = /\b(?:now|next|let me|I['’]ll)\b/i;
const preambleContent = /\n\s*\n|```/;
const reportCue =
  /\b(?:created|published|updated|merged|closed|completed|landed|passed|failed|verified|reviewed|written|filed|read\s+back|is (?:open|in review|blocked|done))\b/i;
const statusCue =
  /\b(?:status|progress|readback|verify|review|check|blocked|done)\b/i;
const reportUncertainty =
  /\b(?:would|might|will|plan to|need to|did not|has not|haven't)\b/i;
