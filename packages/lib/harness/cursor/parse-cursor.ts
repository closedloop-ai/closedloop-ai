import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import {
  baseName,
  collectArtifacts,
  isMeaningfulCwd,
  isSyntheticModelKey,
  noteTimestamp,
  pushTurnDuration,
  safeJson,
  truncateText,
} from "../parser-utils";
import { readStorageTokenCountAlias } from "../token-counts";
import { recordToolResultFacts } from "../tool-result-facts";
import type {
  NormalizedApiError,
  NormalizedMessage,
  NormalizedSession,
  NormalizedTokenRecord,
  NormalizedToolResultError,
  NormalizedToolUse,
  NormalizedTurnDuration,
} from "../types";
import { createNormalizedSession, emptyArtifacts } from "../types";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function readCursorTokenCounts(
  info: Record<string, unknown>,
  context: string
): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
} {
  return {
    input: readStorageTokenCountAlias(info, `${context}.input`, [
      "input_tokens",
      "prompt_tokens",
    ]),
    output: readStorageTokenCountAlias(info, `${context}.output`, [
      "output_tokens",
      "completion_tokens",
    ]),
    cacheRead: readStorageTokenCountAlias(info, `${context}.cache_read`, [
      "cache_read_tokens",
      "cached_input_tokens",
    ]),
    cacheWrite: readStorageTokenCountAlias(info, `${context}.cache_write`, [
      "cache_write_tokens",
      "cache_creation_input_tokens",
    ]),
  };
}

type CursorAccumulator = {
  cwd: string | null;
  model: string | null;
  version: string | null;
  gitBranch: string | null;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  userMessageCount: number;
  assistantMessageCount: number;
  messageTimestamps: string[];
  toolUses: NormalizedToolUse[];
  turnDurations: NormalizedTurnDuration[];
  apiErrors: NormalizedApiError[];
  thinkingBlockCount: number;
  toolResultErrors: NormalizedToolResultError[];
  tokenInput: number;
  tokenOutput: number;
  tokenCacheRead: number;
  tokenCacheWrite: number;
  pendingTurnStartedAt: string | null;
  messages: NormalizedMessage[];
  tokenSeries: NormalizedTokenRecord[];
  currentTurnModel: string | null;
  attributionEvidence: boolean;
};

function createAccumulator(attributionEvidence: boolean): CursorAccumulator {
  return {
    attributionEvidence,
    cwd: null,
    model: null,
    version: null,
    gitBranch: null,
    firstTimestamp: null,
    lastTimestamp: null,
    userMessageCount: 0,
    assistantMessageCount: 0,
    messageTimestamps: [],
    toolUses: [],
    turnDurations: [],
    apiErrors: [],
    thinkingBlockCount: 0,
    toolResultErrors: [],
    tokenInput: 0,
    tokenOutput: 0,
    tokenCacheRead: 0,
    tokenCacheWrite: 0,
    pendingTurnStartedAt: null,
    messages: [],
    tokenSeries: [],
    currentTurnModel: null,
  };
}

type CursorHandler = (
  acc: CursorAccumulator,
  payload: Record<string, unknown>,
  iso: string | null,
  type: string
) => void;

function isMessageRole(
  payload: Record<string, unknown>,
  role: "user" | "assistant"
): boolean {
  return payload.role === role || payload.author === role;
}

function isToolResultError(payload: Record<string, unknown>): boolean {
  const exitCode = asNumberOrNull(payload.exit_code);
  return (
    payload.is_error === true ||
    payload.success === false ||
    (exitCode != null && exitCode > 0) ||
    !!payload.error
  );
}

const handleSessionMeta: CursorHandler = (acc, payload) => {
  if (!acc.cwd) {
    const candidate =
      asStringOrNull(payload.cwd) ??
      asStringOrNull(payload.workdir) ??
      asStringOrNull(payload.workspace);
    if (isMeaningfulCwd(candidate)) {
      acc.cwd = candidate;
    }
  }
  if (!acc.version) {
    acc.version =
      asStringOrNull(payload.version) ??
      asStringOrNull(payload.cli_version) ??
      asStringOrNull(payload.cursor_version);
  }
  if (!acc.model) {
    acc.model = asStringOrNull(payload.model);
  }
  if (!acc.gitBranch) {
    if (typeof payload.git === "object" && payload.git) {
      const git = payload.git as Record<string, unknown>;
      acc.gitBranch = asStringOrNull(git.branch) ?? asStringOrNull(git.ref);
    } else if (payload.git_branch) {
      acc.gitBranch = asStringOrNull(payload.git_branch);
    }
  }
};

const handleTurnContext: CursorHandler = (acc, payload) => {
  if (payload.model) {
    acc.model = asStringOrNull(payload.model);
    acc.currentTurnModel = acc.model;
  }
  if (!acc.cwd && payload.cwd) {
    const candidate = asStringOrNull(payload.cwd);
    if (isMeaningfulCwd(candidate)) {
      acc.cwd = candidate;
    }
  }
};

const handleUserMessage: CursorHandler = (acc, payload, iso) => {
  acc.userMessageCount++;
  if (iso) {
    acc.pendingTurnStartedAt = iso;
  }
  const rawText =
    asStringOrNull(payload.content) ??
    asStringOrNull(payload.text) ??
    asStringOrNull(payload.message);
  const msgModel = acc.currentTurnModel ?? acc.model;
  const cursorResolved = msgModel || "cursor-default";
  acc.messages.push({
    role: "human",
    timestamp: iso,
    text: truncateText(rawText),
    model: msgModel,
    ...(isSyntheticModelKey(cursorResolved) ? { isSynthetic: true } : {}),
  });
};

const handleAssistantMessage: CursorHandler = (acc, payload, iso) => {
  acc.assistantMessageCount++;
  if (iso) {
    acc.messageTimestamps.push(iso);
  }
  pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, iso);
  acc.pendingTurnStartedAt = null;
  const rawText =
    asStringOrNull(payload.content) ?? asStringOrNull(payload.text);
  const msgModel = acc.currentTurnModel ?? acc.model;
  const cursorResolved = msgModel || "cursor-default";
  acc.messages.push({
    role: "assistant",
    timestamp: iso,
    text: truncateText(rawText),
    model: msgModel,
    ...(isSyntheticModelKey(cursorResolved) ? { isSynthetic: true } : {}),
  });
};

const handleReasoning: CursorHandler = (acc) => {
  acc.thinkingBlockCount++;
};

const handleToolCall: CursorHandler = (acc, payload, iso) => {
  acc.toolUses.push({
    name:
      asStringOrNull(payload.name) ??
      asStringOrNull(payload.tool_name) ??
      asStringOrNull(payload.command_name) ??
      "tool",
    timestamp: iso || acc.firstTimestamp,
    input: safeJson(
      payload.arguments == null ? payload.input : payload.arguments
    ),
  });
};

const handleFileEdit: CursorHandler = (acc, payload, iso) => {
  acc.toolUses.push({
    name: "file_edit",
    timestamp: iso || acc.firstTimestamp,
    input: payload.file || payload.path || null,
  });
};

function resolveToolResultOutput(
  payload: Record<string, unknown>
): string | null {
  if (typeof payload.output === "string") {
    return payload.output;
  }
  if (typeof payload.content === "string") {
    return payload.content;
  }
  if (payload.result == null) {
    return null;
  }
  return JSON.stringify(payload.result);
}

const handleToolResult: CursorHandler = (acc, payload, iso) => {
  const isErr = isToolResultError(payload);
  if (isErr) {
    const content =
      typeof payload.output === "string"
        ? payload.output.slice(0, 500)
        : JSON.stringify(payload.error || payload.output || payload).slice(
            0,
            500
          );
    acc.toolResultErrors.push({ content, timestamp: iso });
  }

  const lastTool = acc.toolUses.length > 0 ? acc.toolUses.at(-1) : null;
  if (lastTool) {
    const cursorResultText = resolveToolResultOutput(payload);
    if (acc.attributionEvidence) {
      recordToolResultFacts(lastTool, cursorResultText, isErr);
    }
    lastTool.output = truncateText(cursorResultText, 4096);
    if (cursorResultText !== null && cursorResultText !== undefined) {
      lastTool.outputFootprintTokens =
        estimateAgentComponentFootprintTokens(cursorResultText);
    }
    if (isErr) {
      lastTool.isError = true;
    }
  }
};

const handleTokenCount: CursorHandler = (acc, payload, iso) => {
  const info = asRecord(payload.usage ?? payload.token_count ?? payload);
  const tokens = readCursorTokenCounts(info, "cursor.usage");
  acc.tokenInput = tokens.input;
  acc.tokenOutput = tokens.output;
  acc.tokenCacheRead = tokens.cacheRead;
  acc.tokenCacheWrite = tokens.cacheWrite;
  if (payload.model) {
    acc.model = asStringOrNull(payload.model);
  }

  const tokenTs = iso || acc.lastTimestamp || acc.firstTimestamp;
  if (tokenTs) {
    acc.tokenSeries.push({
      timestamp: tokenTs,
      model: acc.currentTurnModel ?? acc.model ?? "cursor-default",
      input: acc.tokenInput,
      output: acc.tokenOutput,
      cacheRead: acc.tokenCacheRead,
      cacheWrite: acc.tokenCacheWrite,
    });
  }
};

const handleError: CursorHandler = (acc, payload, iso, type) => {
  acc.apiErrors.push({
    type,
    message:
      (typeof payload.message === "string" && payload.message) ||
      asStringOrNull(payload.error) ||
      "Cursor error",
    timestamp: iso,
  });
};

const CURSOR_EVENT_HANDLERS = new Map<string, CursorHandler>([
  ["session_meta", handleSessionMeta],
  ["session.created", handleSessionMeta],
  ["session_start", handleSessionMeta],
  ["turn_context", handleTurnContext],
  ["turn.context", handleTurnContext],
  ["model_context", handleTurnContext],
  ["user_message", handleUserMessage],
  ["human_message", handleUserMessage],
  ["assistant_message", handleAssistantMessage],
  ["agent_message", handleAssistantMessage],
  ["reasoning", handleReasoning],
  ["thinking", handleReasoning],
  ["agent_reasoning", handleReasoning],
  ["tool_call", handleToolCall],
  ["function_call", handleToolCall],
  ["tool_use", handleToolCall],
  ["command_execution", handleToolCall],
  ["terminal_command", handleToolCall],
  ["file_edit", handleFileEdit],
  ["apply_edit", handleFileEdit],
  ["code_edit", handleFileEdit],
  ["tool_result", handleToolResult],
  ["tool_output", handleToolResult],
  ["command_output", handleToolResult],
  ["token_count", handleTokenCount],
  ["usage", handleTokenCount],
  ["token_usage", handleTokenCount],
  ["error", handleError],
  ["api_error", handleError],
  ["stream_error", handleError],
]);

function processCursorLine(
  acc: CursorAccumulator,
  line: string,
  noteTs: (raw: unknown) => string | null
): void {
  if (!line.trim()) {
    return;
  }
  let rec: unknown;
  try {
    rec = JSON.parse(line);
  } catch {
    return;
  }
  if (!rec || typeof rec !== "object") {
    return;
  }

  const record = rec as Record<string, unknown>;
  const ts = record.timestamp || record.ts || record.created_at || null;
  const iso = noteTs(ts);
  const type = typeof record.type === "string" ? record.type : "";
  const payload = asRecord(record.payload ?? record.data ?? record);

  const handler = CURSOR_EVENT_HANDLERS.get(type);
  if (handler) {
    handler(acc, payload, iso, type);
    return;
  }
  if (type === "message") {
    if (isMessageRole(payload, "user")) {
      handleUserMessage(acc, payload, iso, type);
    }
    if (isMessageRole(payload, "assistant")) {
      handleAssistantMessage(acc, payload, iso, type);
    }
    return;
  }
  if (!type && (payload.cwd || payload.workdir || payload.workspace)) {
    handleSessionMeta(acc, payload, iso, type);
  }
}

function buildCursorSession(
  acc: CursorAccumulator,
  sessionId: string
): NormalizedSession {
  const tokensByModel: NormalizedSession["tokensByModel"] = Object.create(null);
  if (
    acc.tokenInput ||
    acc.tokenOutput ||
    acc.tokenCacheRead ||
    acc.tokenCacheWrite
  ) {
    const key = acc.model || "cursor-default";
    tokensByModel[key] = {
      input: acc.tokenInput,
      output: acc.tokenOutput,
      cacheRead: acc.tokenCacheRead,
      cacheWrite: acc.tokenCacheWrite,
    };
  }

  const projectName = acc.cwd
    ? baseName(acc.cwd)
    : `Cursor Session ${sessionId.slice(0, 8)}`;

  const artifacts =
    acc.toolUses.length > 0
      ? collectArtifacts(acc.toolUses, acc.cwd)
      : emptyArtifacts();

  return createNormalizedSession({
    sessionId,
    name: projectName,
    cwd: acc.cwd,
    model: acc.model,
    version: acc.version,
    gitBranch: acc.gitBranch,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp,
    userMessages: acc.userMessageCount,
    assistantMessages: acc.assistantMessageCount,
    tokensByModel: { ...tokensByModel },
    messageTimestamps: acc.messageTimestamps,
    toolUses: acc.toolUses,
    apiErrors: acc.apiErrors,
    turnDurations: acc.turnDurations,
    entrypoint: "cursor",
    thinkingBlockCount: acc.thinkingBlockCount,
    toolResultErrors: acc.toolResultErrors,
    messages: acc.messages,
    tokenSeries: acc.tokenSeries,
    artifacts,
  });
}

export async function parseCursorTranscript(
  lines: AsyncIterable<string> | Iterable<string>,
  options: {
    sessionId: string;
    attributionEvidence?: boolean;
  }
): Promise<NormalizedSession | null> {
  const sessionId = options.sessionId;
  const acc = createAccumulator(options.attributionEvidence ?? true);
  const noteTs = (raw: unknown): string | null => noteTimestamp(acc, raw);

  for await (const line of lines) {
    processCursorLine(acc, line, noteTs);
  }

  if (!acc.firstTimestamp) {
    return null;
  }

  return buildCursorSession(acc, sessionId);
}
