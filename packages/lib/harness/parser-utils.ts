import { parsePullRequestNumber } from "@repo/api/src/types/session-artifact-link";
import type {
  NormalizedArtifacts,
  NormalizedPrRef,
  NormalizedToolKind,
  NormalizedToolUse,
  NormalizedTurnDuration,
} from "./types";

export const HARNESS_TOOL_NAMES: ReadonlySet<string> = new Set([
  "Agent",
  "Task",
  "TaskCreate",
  "TaskUpdate",
  "TaskGet",
  "TaskList",
  "TaskOutput",
  "TaskStop",
  "ToolSearch",
  "Monitor",
  "Workflow",
  "SendMessage",
  "Skill",
  "ExitPlanMode",
  "EnterPlanMode",
  "EnterWorktree",
  "ExitWorktree",
  "ScheduleWakeup",
  "CronCreate",
  "CronDelete",
  "CronList",
  "PushNotification",
  "RemoteTrigger",
]);

export const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set([
  "Bash",
  "shell",
  "exec_command",
  "run_terminal_command",
]);

export function classifyToolKind(name: string): NormalizedToolKind {
  if (name.startsWith("mcp__")) {
    return "mcp";
  }
  return HARNESS_TOOL_NAMES.has(name) ? "harness" : "builtin";
}

const HAS_EXPLICIT_ZONE = /(Z|[+-]\d{2}:?\d{2})$/;

export function toIso(ts: unknown): string | null {
  if (ts == null) {
    return null;
  }
  if (typeof ts === "number") {
    const ms = ts > 0 && ts < 1e12 ? ts * 1000 : ts;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof ts === "string") {
    const zoned = HAS_EXPLICIT_ZONE.test(ts) ? ts : `${ts}Z`;
    const date = new Date(zoned);
    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
    const asWritten = new Date(ts);
    return Number.isNaN(asWritten.getTime()) ? null : asWritten.toISOString();
  }
  return null;
}

export function safeJson(v: unknown): unknown {
  if (v == null) {
    return null;
  }
  if (typeof v === "object") {
    return v;
  }
  if (typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  }
  return v;
}

export function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function extractErrorMessage(value: unknown, depth = 0): string | null {
  if (value == null || depth > 4) {
    return null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const message = extractErrorMessage(entry, depth + 1);
      if (message) {
        return message;
      }
    }
    return null;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of ["message", "error", "details", "text", "content"]) {
      const message = extractErrorMessage(obj[key], depth + 1);
      if (message) {
        return message;
      }
    }
  }
  return null;
}

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

export function truncateText(
  text: string | null | undefined,
  maxBytes = 4096
): string | null {
  if (text == null || text.length === 0) {
    return null;
  }
  const bytes = TEXT_ENCODER.encode(text);
  if (bytes.length <= maxBytes) {
    return text;
  }
  return TEXT_DECODER.decode(bytes.subarray(0, maxBytes));
}

export function computeLineDelta(
  oldText: string | null | undefined,
  newText: string | null | undefined
): { add: number; del: number } {
  const oldLines = oldText ? oldText.split("\n") : [];
  const newLines = newText ? newText.split("\n") : [];
  const counts = new Map<string, number>();
  for (const line of oldLines) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  for (const line of newLines) {
    counts.set(line, (counts.get(line) ?? 0) - 1);
  }
  let add = 0;
  let del = 0;
  for (const surplus of counts.values()) {
    if (surplus > 0) {
      del += surplus;
    } else if (surplus < 0) {
      add += -surplus;
    }
  }
  return { add, del };
}

export function computeUnifiedDiffDelta(patch: string): {
  add: number;
  del: number;
} {
  let add = 0;
  let del = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) {
      add++;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      del++;
    }
  }
  return { add, del };
}

export function countDiffFiles(patch: string): number {
  let count = 0;
  for (const line of patch.split("\n")) {
    if (
      line.startsWith("--- ") ||
      line.startsWith("*** Add File:") ||
      line.startsWith("*** Update File:") ||
      line.startsWith("*** Delete File:")
    ) {
      count++;
    }
  }
  return count;
}

export function isMeaningfulCwd(cwd: string | null | undefined): boolean {
  if (!cwd) {
    return false;
  }
  const trimmed = cwd.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (/^\/+$/.test(trimmed) || /^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    return false;
  }
  return true;
}

export function extractRepoFromCwd(
  cwd: string | null | undefined
): string | null {
  if (!cwd) {
    return null;
  }
  const parts = cwd.replace(/\/+$/, "").split("/");
  const last = parts.at(-1);
  return last && last.length > 0 ? last : null;
}

export function baseName(p: string): string {
  const trimmed = p.replace(/[/\\]+$/, "");
  const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return lastSep === -1 ? trimmed : trimmed.slice(lastSep + 1);
}

export const PR_TOOL_PATTERNS = new Set([
  "create_pull_request",
  "github.create_pr",
  "github__create_pull_request",
  "mcp__github__create_pull_request",
]);

export const GITHUB_PR_URL_RE =
  /https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(?!new\b)(\d+)(?=$|[/?#\s)\]}"'<>]|[.,;:!?](?:\s|$)|\.(?:diff|patch)(?=$|[?#\s)\]}"'<>]))/g;

export const FIXTURE_OWNER_RE =
  /^(?:owner|acme|org|example|test-org|sample|fixtures?|placeholder|repo)$/i;

export function flattenTextValues(value: unknown, depth = 0): string[] {
  if (value == null || depth > 4) {
    return [];
  }
  if (typeof value === "string") {
    return value.length > 0 ? [value] : [];
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => flattenTextValues(entry, depth + 1));
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((entry) =>
      flattenTextValues(entry, depth + 1)
    );
  }
  return [];
}

function extractPrUrlsFromText(
  text: string
): Array<{ number: string; repo: string; url: string }> {
  const refs: Array<{ number: string; repo: string; url: string }> = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(GITHUB_PR_URL_RE)) {
    const owner = match[1];
    const repo = match[2];
    const number = match[3];
    const prNumber = number ? parsePullRequestNumber(number) : null;
    if (!(owner && repo && prNumber) || FIXTURE_OWNER_RE.test(owner)) {
      continue;
    }
    const canonicalNumber = String(prNumber);
    const url = `https://github.com/${owner}/${repo}/pull/${canonicalNumber}`;
    if (seen.has(url)) {
      continue;
    }
    seen.add(url);
    refs.push({ number: canonicalNumber, repo: `${owner}/${repo}`, url });
  }
  return refs;
}

export function extractPrReferences(
  toolName: string,
  input: unknown,
  output?: unknown,
  mcp?: Pick<NormalizedToolUse, "mcpServer" | "mcpMethod">
): NormalizedPrRef[] {
  const refs: NormalizedPrRef[] = [];
  const seen = new Set<string>();

  for (const text of [
    ...flattenTextValues(input),
    ...flattenTextValues(output),
  ]) {
    for (const ref of extractPrUrlsFromText(text)) {
      if (seen.has(ref.url)) {
        continue;
      }
      seen.add(ref.url);
      refs.push(ref);
    }
  }

  if (!input || typeof input !== "object") {
    return refs;
  }
  const obj = input as Record<string, unknown>;

  if (PR_TOOL_PATTERNS.has(toolName)) {
    if (refs.length > 0) {
      return refs;
    }
    const repo = typeof obj.repo === "string" ? obj.repo : undefined;
    const key = `${repo ?? ""}:pending`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push({ number: "pending", repo });
    }
    return refs;
  }

  const toolUse: NormalizedToolUse = {
    name: toolName,
    timestamp: null,
    input,
    mcpServer: mcp?.mcpServer,
    mcpMethod: mcp?.mcpMethod,
  };
  if (isShellCommandToolUse(toolUse)) {
    const cmd = shellCommand(toolUse);
    const match = cmd.match(GH_PR_CREATE_HINT_RE);
    if (match && refs.length === 0) {
      const key = ":pending";
      if (!seen.has(key)) {
        seen.add(key);
        refs.push({ number: "pending" });
      }
    }
  }
  return refs;
}

const ISSUE_KEY_RE = /\b([A-Z]+-\d+)\b/g;
const ISSUE_HASH_RE = /#(\d+)\b/g;
const ISSUE_TOOL_PATTERNS = new Set([
  "linear.get_issue",
  "github.get_issue",
  "mcp__linear-server__get_issue",
  "mcp__github__get_issue",
]);

export function extractIssueReferences(
  toolName: string,
  input: unknown
): Array<{ key: string }> {
  const refs: Array<{ key: string }> = [];
  const seen = new Set<string>();
  if (!input || typeof input !== "object") {
    return refs;
  }
  const obj = input as Record<string, unknown>;

  if (ISSUE_TOOL_PATTERNS.has(toolName)) {
    const key =
      typeof obj.issue_id === "string"
        ? obj.issue_id
        : typeof obj.issueId === "string"
          ? obj.issueId
          : null;
    if (key && !seen.has(key)) {
      seen.add(key);
      refs.push({ key });
    }
  }

  const textFields = [
    obj.command,
    obj.query,
    obj.body,
    obj.prompt,
    obj.description,
  ];
  for (const field of textFields) {
    if (typeof field !== "string") {
      continue;
    }
    for (const m of field.matchAll(ISSUE_KEY_RE)) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        refs.push({ key: m[1] });
      }
    }
    for (const m of field.matchAll(ISSUE_HASH_RE)) {
      const k = `#${m[1]}`;
      if (!seen.has(k)) {
        seen.add(k);
        refs.push({ key: k });
      }
    }
  }
  return refs;
}

export function isSyntheticModelKey(model: string): boolean {
  return model.endsWith("-default");
}

export function collectArtifacts(
  toolUses: Pick<
    NormalizedToolUse,
    "name" | "input" | "output" | "mcpServer" | "mcpMethod"
  >[],
  cwd: string | null | undefined
): NormalizedArtifacts {
  const prs: NormalizedPrRef[] = [];
  const issues: Array<{ key: string }> = [];
  const seenPr = new Set<string>();
  const seenIssue = new Set<string>();

  for (const tu of toolUses) {
    for (const pr of extractPrReferences(tu.name, tu.input, tu.output, tu)) {
      const k = pr.url ?? `${pr.repo ?? ""}:${pr.number}`;
      if (!seenPr.has(k)) {
        seenPr.add(k);
        prs.push(pr);
      }
    }
    for (const issue of extractIssueReferences(tu.name, tu.input)) {
      if (!seenIssue.has(issue.key)) {
        seenIssue.add(issue.key);
        issues.push(issue);
      }
    }
  }

  return { prs, issues, repo: extractRepoFromCwd(cwd) };
}

type TimestampBounds = {
  firstTimestamp: string | null;
  lastTimestamp: string | null;
};

export function noteTimestamp(
  bounds: TimestampBounds,
  raw: unknown
): string | null {
  const iso = toIso(raw);
  if (!iso) {
    return null;
  }
  if (!bounds.firstTimestamp || iso < bounds.firstTimestamp) {
    bounds.firstTimestamp = iso;
  }
  if (!bounds.lastTimestamp || iso > bounds.lastTimestamp) {
    bounds.lastTimestamp = iso;
  }
  return iso;
}

export function pushTurnDuration(
  turnDurations: NormalizedTurnDuration[],
  startedAtIso: string | null,
  endedAtIso: string | null
): void {
  if (!(startedAtIso && endedAtIso)) {
    return;
  }
  const durationMs =
    new Date(endedAtIso).getTime() - new Date(startedAtIso).getTime();
  if (!isValidTurnDurationMs(durationMs)) {
    return;
  }
  turnDurations.push({ durationMs, timestamp: endedAtIso });
}

export function shellCommand(tool: NormalizedToolUse): string {
  const input = tool.input as Record<string, unknown> | string | undefined;
  if (!input) {
    return "";
  }
  if (typeof input === "string") {
    return input;
  }
  if (Array.isArray(input)) {
    return input.join(" ");
  }
  if (typeof input.command === "string") {
    return input.command;
  }
  if (Array.isArray(input.command)) {
    return input.command.join(" ");
  }
  if (typeof input.cmd === "string") {
    return input.cmd;
  }
  if (Array.isArray(input.cmd)) {
    return input.cmd.join(" ");
  }
  return "";
}

function coerceArgvElement(element: unknown): string {
  return element === null || element === undefined ? "" : String(element);
}

export function shellCommandArgv(
  tool: NormalizedToolUse
): readonly string[] | null {
  const input = tool.input as Record<string, unknown> | string | undefined;
  if (!input || typeof input === "string") {
    return null;
  }
  if (Array.isArray(input)) {
    return input.map((element) => coerceArgvElement(element));
  }
  if (typeof input.command === "string") {
    return null;
  }
  if (Array.isArray(input.command)) {
    return input.command.map((element) => coerceArgvElement(element));
  }
  if (typeof input.cmd === "string") {
    return null;
  }
  if (Array.isArray(input.cmd)) {
    return input.cmd.map((element) => coerceArgvElement(element));
  }
  return null;
}

export function toolResultText(
  block: Record<string, unknown>,
  maxChars = Number.POSITIVE_INFINITY
): string {
  if (typeof block.content === "string") {
    return block.content.slice(0, maxChars);
  }
  let text = "";
  let remaining = Math.max(0, maxChars);
  for (const entry of Array.isArray(block.content) ? block.content : []) {
    if (remaining === 0) {
      break;
    }
    const part = entry as Record<string, unknown> | null;
    if (part && typeof part.text === "string") {
      if (text.length > 0) {
        text += "\n";
        remaining -= 1;
      }
      if (remaining > 0) {
        const kept = part.text.slice(0, remaining);
        text += kept;
        remaining -= kept.length;
      }
    }
  }
  return text;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

export function msToIso(ms: number): string | null {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const GH_PR_CREATE_HINT_RE = /gh\s+pr\s+create/;

export function isShellCommandToolUse(tu: NormalizedToolUse): boolean {
  if (SHELL_TOOL_NAMES.has(tu.name)) {
    return true;
  }
  if (
    classifyToolKind(tu.name) !== "mcp" &&
    tu.mcpServer == null &&
    tu.mcpMethod == null
  ) {
    return false;
  }
  if (typeof tu.input === "string" || Array.isArray(tu.input)) {
    return false;
  }
  return shellCommand(tu) !== "";
}

export const MAX_HARNESS_SHORT_TEXT_CHARS = 8192;

export function boundedStringValue(value: unknown): string | null {
  const text = stringValue(value);
  if (text === null || text.length > MAX_HARNESS_SHORT_TEXT_CHARS) {
    return null;
  }
  return text;
}

export function countValue(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function isValidTurnDurationMs(durationMs: number): boolean {
  return Number.isFinite(durationMs) && durationMs >= 0;
}
