import fs from "node:fs";
import path from "node:path";
import { isRecord } from "../../../shared/type-guards.js";
import {
  createParseQualityScan,
  readJsonlLinesWithQuality,
} from "../engine/parse-quality-scan.js";
import {
  fileCreatedAtFromStats,
  stampFileCreatedAt,
} from "../file-created-at.js";
import { coldReadGate } from "../parsing/cold-read-gate.js";
import {
  collectArtifacts,
  extractErrorMessage,
  isMeaningfulCwd,
  isSyntheticModelKey,
  noteTimestamp,
  pushTurnDuration,
  safeJson,
  toIso,
  truncateText,
} from "../parsing/parser-utils.js";
import type { NormalizedSession } from "../types.js";
import { createNormalizedSession } from "../types.js";
import {
  CLI_EVENT_HANDLERS,
  type CliEventAccumulator,
} from "./copilot-cli-events.js";
import type { BaseSessionAccumulator } from "./copilot-session-accumulator.js";
import { extractText } from "./copilot-text.js";
import {
  addTokenFields,
  hasTokenFields,
  maxTokenFields,
  readCopilotUsage,
} from "./copilot-token-fields.js";

function get(value: unknown, key: string): unknown {
  if (isRecord(value)) {
    return value[key];
  }
  return undefined;
}

function resolveUsageObject(
  source: Record<string, unknown>
): Record<string, unknown> | null {
  const usageInfo =
    source.usage ||
    source.tokenUsage ||
    source.token_count ||
    get(source.response, "usage") ||
    get(source.result, "usage") ||
    null;
  return usageInfo && typeof usageInfo === "object"
    ? (usageInfo as Record<string, unknown>)
    : null;
}

function resolveRequestModel(source: Record<string, unknown>): string | null {
  return (source.model ||
    source.modelId ||
    get(source.response, "model") ||
    get(source.result, "model") ||
    null) as string | null;
}

function hasRenderableContent(value: unknown, depth = 0): boolean {
  if (value == null || depth > 4) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((entry) => hasRenderableContent(entry, depth + 1));
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some((entry) =>
      hasRenderableContent(entry, depth + 1)
    );
  }
  return false;
}

function collectToolCalls(
  value: unknown,
  depth = 0,
  out: unknown[] = []
): unknown[] {
  if (value == null || depth > 4) {
    return out;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectToolCalls(entry, depth + 1, out);
    }
    return out;
  }
  if (typeof value !== "object") {
    return out;
  }

  const obj = value as Record<string, unknown>;
  for (const key of ["toolCalls", "tool_calls", "functionCalls"]) {
    const calls = obj[key];
    if (Array.isArray(calls)) {
      for (const call of calls) {
        out.push(call);
      }
    }
  }

  for (const key of [
    "message",
    "request",
    "prompt",
    "input",
    "response",
    "result",
    "reply",
    "output",
  ]) {
    collectToolCalls(obj[key], depth + 1, out);
  }
  return out;
}

type ChatEntry = {
  role: "user" | "assistant";
  timestamp: unknown;
  toolCalls?: unknown[];
  text?: string | null;
  thinking?: boolean;
  error?: string | null;
  model?: string | null;
  usage?: Record<string, unknown> | null;
  toolResults?: Array<{ name: string; content: unknown; isError?: boolean }>;
};

function collectToolResults(
  req: Record<string, unknown>
): Array<{ name: string; content: unknown; isError?: boolean }> {
  const results: Array<{ name: string; content: unknown; isError?: boolean }> =
    [];
  for (const outer of ["response", "result", "reply", "output"]) {
    const container = req[outer];
    if (!container || typeof container !== "object") {
      continue;
    }
    const containerObj = container as Record<string, unknown>;
    for (const key of ["toolResults", "tool_results", "functionResults"]) {
      const arr = containerObj[key];
      if (!Array.isArray(arr)) {
        continue;
      }
      for (const entry of arr) {
        if (!entry || typeof entry !== "object") {
          continue;
        }
        const e = entry as Record<string, unknown>;
        results.push({
          name: String(e.name || e.toolName || e.tool || "copilot_tool"),
          content: e.content ?? e.result ?? e.output ?? null,
          isError: Boolean(e.isError || e.is_error || e.error),
        });
      }
    }
  }
  return results;
}

function normalizeChatRequest(
  request: unknown,
  sessionData: Record<string, unknown>
): ChatEntry[] {
  if (!request || typeof request !== "object") {
    return [];
  }
  const req = request as Record<string, unknown>;

  const requestTimestamp =
    req.timestamp ||
    req.created_at ||
    req.createdAt ||
    req.requestDate ||
    get(req.message, "timestamp") ||
    get(req.message, "createdAt") ||
    sessionData.creationDate ||
    null;
  const responseTimestamp =
    req.responseTimestamp ||
    req.responseDate ||
    req.updatedAt ||
    get(req.response, "timestamp") ||
    get(req.result, "timestamp") ||
    sessionData.lastMessageDate ||
    requestTimestamp;
  const userPayload = req.message ?? req.request ?? req.prompt ?? req.input;
  const assistantPayload =
    req.response ?? req.result ?? req.reply ?? req.output;
  const toolCalls = collectToolCalls(req);
  const assistantError = extractErrorMessage(
    req.responseError ??
      req.error ??
      get(req.result, "error") ??
      get(req.response, "error")
  );

  const userText = extractText(userPayload);
  const assistantText = extractText(assistantPayload);

  const reqModel = resolveRequestModel(req);

  const usageObj = resolveUsageObject(req);

  const toolResults = collectToolResults(req);

  const entries: ChatEntry[] = [];
  if (
    hasRenderableContent(userPayload) ||
    req.id != null ||
    req.requestId != null
  ) {
    entries.push({
      role: "user",
      timestamp: requestTimestamp,
      text: truncateText(userText),
      model: reqModel,
    });
  }

  if (
    hasRenderableContent(assistantPayload) ||
    assistantError != null ||
    toolCalls.length > 0 ||
    req.response != null ||
    req.result != null ||
    req.reply != null ||
    req.output != null
  ) {
    const isThinking = Boolean(
      req.thinking ||
        req.reasoning ||
        get(req.response, "thinking") ||
        get(req.response, "reasoning") ||
        get(req.result, "thinking") ||
        get(req.result, "reasoning")
    );
    entries.push({
      role: "assistant",
      timestamp: responseTimestamp,
      toolCalls,
      text: isThinking ? null : truncateText(assistantText),
      thinking: isThinking,
      error: assistantError,
      model: reqModel,
      usage: usageObj,
      toolResults,
    });
  }

  return entries;
}

function normalizeChatMessages(data: Record<string, unknown>): unknown[] {
  for (const key of ["messages", "turns", "history"]) {
    const value = data[key];
    if (Array.isArray(value) && value.length > 0) {
      return value;
    }
  }

  const requests = Array.isArray(data.requests) ? data.requests : [];
  return requests.flatMap((request) => normalizeChatRequest(request, data));
}

type ChatAccumulator = BaseSessionAccumulator & {
  sessionModel: string | null;
  seenTokenSeriesTimestamps: Set<string>;
};

type ChatMessageContext = {
  msgObj: Record<string, unknown>;
  iso: string | null;
  msgModel: string | null;
  synthetic: true | undefined;
};

function handleUserChatMessage(
  acc: ChatAccumulator,
  { msgObj, iso, msgModel, synthetic }: ChatMessageContext
): void {
  acc.userMessageCount++;
  if (iso) {
    acc.pendingTurnStartedAt = iso;
  }
  acc.normalizedMessages.push({
    role: "human",
    timestamp: iso,
    text: truncateText((msgObj.text as string | null) ?? extractText(msgObj)),
    model: msgModel,
    ...(synthetic ? { isSynthetic: true } : {}),
  });
}

function handleAssistantChatMessage(
  acc: ChatAccumulator,
  { msgObj, iso, msgModel, synthetic }: ChatMessageContext
): void {
  acc.assistantMessageCount++;
  if (iso) {
    acc.messageTimestamps.push(iso);
  }
  pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, iso);
  acc.pendingTurnStartedAt = null;

  const isThinking = Boolean(msgObj.thinking || msgObj.reasoning);
  acc.normalizedMessages.push({
    role: "assistant",
    timestamp: iso,
    text: isThinking
      ? null
      : truncateText((msgObj.text as string | null) ?? extractText(msgObj)),
    model: msgModel,
    ...(isThinking ? { isThinking: true } : {}),
    ...(synthetic ? { isSynthetic: true } : {}),
  });

  const msgUsage = msgObj.usage as Record<string, unknown> | null | undefined;
  if (msgUsage && typeof msgUsage === "object" && iso) {
    const tokens = readCopilotUsage(msgUsage, "copilot.message");
    if (hasTokenFields(tokens)) {
      acc.tokenSeries.push({
        timestamp: iso,
        model: msgModel || acc.sessionModel || "copilot-default",
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead,
        cacheWrite: tokens.cacheWrite,
      });
      acc.seenTokenSeriesTimestamps.add(iso);
    }
  }
}

const CHAT_ROLE_HANDLERS = new Map<
  string,
  (acc: ChatAccumulator, ctx: ChatMessageContext) => void
>([
  ["user", handleUserChatMessage],
  ["human", handleUserChatMessage],
  ["assistant", handleAssistantChatMessage],
  ["copilot", handleAssistantChatMessage],
  ["bot", handleAssistantChatMessage],
]);

function accumulateChatToolCalls(
  acc: ChatAccumulator,
  { msgObj, iso }: ChatMessageContext
): void {
  const calls =
    msgObj.toolCalls ||
    msgObj.tool_calls ||
    msgObj.functionCalls ||
    collectToolCalls(msgObj);
  if (!Array.isArray(calls)) {
    return;
  }
  for (const call of calls) {
    if (!call) {
      continue;
    }
    const callObj = call as Record<string, unknown>;
    const rawOutput =
      callObj.result ?? callObj.output ?? callObj.response ?? null;
    const outputText =
      typeof rawOutput === "string" ? truncateText(rawOutput) : rawOutput;
    const callIsError = Boolean(callObj.isError || callObj.is_error);
    acc.toolUses.push({
      name: String(
        callObj.name || get(callObj.function, "name") || "copilot_tool"
      ),
      timestamp: iso || acc.firstTimestamp,
      input: safeJson(callObj.arguments || callObj.input || callObj.parameters),
      ...(outputText == null ? {} : { output: outputText }),
      ...(callIsError ? { isError: true } : {}),
    });
  }
}

function accumulateChatToolResults(
  acc: ChatAccumulator,
  { msgObj }: ChatMessageContext
): void {
  const toolResults = msgObj.toolResults;
  if (!Array.isArray(toolResults)) {
    return;
  }
  for (const tr of toolResults) {
    if (!tr || typeof tr !== "object") {
      continue;
    }
    const trObj = tr as Record<string, unknown>;
    const rawContent = trObj.content ?? trObj.result ?? trObj.output ?? null;
    const contentText =
      typeof rawContent === "string" ? truncateText(rawContent) : rawContent;
    const trName = String(trObj.name || "copilot_tool");
    const matchIdx = acc.toolUses.findLastIndex(
      (tu) => tu.name === trName && tu.output == null
    );
    if (matchIdx >= 0) {
      if (contentText != null) {
        acc.toolUses[matchIdx].output = contentText;
      }
      if (trObj.isError || trObj.is_error) {
        acc.toolUses[matchIdx].isError = true;
      }
    }
  }
}

function accumulateChatThinkingAndErrors(
  acc: ChatAccumulator,
  { msgObj, iso }: ChatMessageContext
): void {
  if (msgObj.thinking || msgObj.reasoning) {
    acc.thinkingBlockCount++;
  }
  const errorMessage = extractErrorMessage(msgObj.error);
  if (errorMessage) {
    acc.apiErrors.push({
      type: "error",
      message: errorMessage,
      timestamp: iso,
    });
  }
}

function accumulateChatEmbeddedUsage(
  acc: ChatAccumulator,
  { msgObj }: ChatMessageContext
): void {
  const usageObj = resolveUsageObject(msgObj);
  if (usageObj) {
    addTokenFields(
      acc.tokenFields,
      readCopilotUsage(usageObj, "copilot.embedded_usage"),
      "copilot.embedded_usage_sum"
    );
  }
}

function accumulateRequestTokenSeries(
  acc: ChatAccumulator,
  reqObj: Record<string, unknown>,
  dataObj: Record<string, unknown>
): void {
  const usageObj = resolveUsageObject(reqObj);
  if (!usageObj) {
    return;
  }
  const reqTs = toIso(
    reqObj.responseTimestamp ||
      reqObj.responseDate ||
      reqObj.updatedAt ||
      get(reqObj.response, "timestamp") ||
      get(reqObj.result, "timestamp") ||
      reqObj.timestamp ||
      reqObj.created_at ||
      reqObj.createdAt ||
      dataObj.lastMessageDate ||
      null
  );
  if (!reqTs) {
    return;
  }
  if (acc.seenTokenSeriesTimestamps.has(reqTs)) {
    return;
  }
  const reqModel = resolveRequestModel(reqObj);
  const tokens = readCopilotUsage(usageObj, "copilot.request_usage");
  if (hasTokenFields(tokens)) {
    acc.tokenSeries.push({
      timestamp: reqTs,
      model: reqModel || acc.sessionModel || "copilot-default",
      input: tokens.input,
      output: tokens.output,
      cacheRead: tokens.cacheRead,
      cacheWrite: tokens.cacheWrite,
    });
    acc.seenTokenSeriesTimestamps.add(reqTs);
  }
}

const MAX_CHAT_FILE_BYTES = 64 * 1024 * 1024;

export function parseChatSessionFile(
  filePath: string,
  workspacePath: string | null
): NormalizedSession | null {
  let data: unknown;
  try {
    if (fs.statSync(filePath).size > MAX_CHAT_FILE_BYTES) {
      return null;
    }
    data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }

  if (!data || typeof data !== "object") {
    return null;
  }
  const dataObj = data as Record<string, unknown>;

  const sessionId = String(
    dataObj.sessionId || dataObj.id || path.basename(filePath, ".json")
  );

  const rawRequests = Array.isArray(dataObj.requests) ? dataObj.requests : [];

  const messages = normalizeChatMessages(dataObj);
  if (!Array.isArray(messages) || messages.length === 0) {
    return null;
  }

  const model = (dataObj.model || dataObj.modelId || null) as string | null;

  const acc: ChatAccumulator = {
    firstTimestamp: null,
    lastTimestamp: null,
    userMessageCount: 0,
    assistantMessageCount: 0,
    thinkingBlockCount: 0,
    pendingTurnStartedAt: null,
    messageTimestamps: [],
    toolUses: [],
    turnDurations: [],
    apiErrors: [],
    toolResultErrors: [],
    tokenFields: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    normalizedMessages: [],
    tokenSeries: [],
    sessionModel: model,
    seenTokenSeriesTimestamps: new Set(),
  };

  const noteTs = (raw: unknown): string | null => noteTimestamp(acc, raw);

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") {
      continue;
    }
    const msgObj = msg as Record<string, unknown>;
    const ts =
      msgObj.timestamp ||
      msgObj.created_at ||
      msgObj.createdAt ||
      msgObj.date ||
      null;
    const iso = noteTs(ts);
    const role = msgObj.role || msgObj.author || msgObj.type || "";

    const msgModel = (msgObj.model as string | null) || null;
    const resolvedModel = msgModel || model || "copilot-default";
    const synthetic = isSyntheticModelKey(resolvedModel) ? true : undefined;
    const ctx: ChatMessageContext = { msgObj, iso, msgModel, synthetic };

    const handler =
      typeof role === "string" ? CHAT_ROLE_HANDLERS.get(role) : undefined;
    handler?.(acc, ctx);

    accumulateChatToolCalls(acc, ctx);
    accumulateChatToolResults(acc, ctx);
    accumulateChatThinkingAndErrors(acc, ctx);
    accumulateChatEmbeddedUsage(acc, ctx);
  }

  for (const req of rawRequests) {
    if (!req || typeof req !== "object") {
      continue;
    }
    accumulateRequestTokenSeries(acc, req as Record<string, unknown>, dataObj);
  }

  const topUsage =
    dataObj.usage || dataObj.tokenUsage || dataObj.token_count || null;
  if (topUsage && typeof topUsage === "object") {
    const u = topUsage as Record<string, unknown>;
    maxTokenFields(acc.tokenFields, readCopilotUsage(u, "copilot.top_usage"));
  }

  if (!acc.firstTimestamp) {
    try {
      const stat = fs.statSync(filePath);
      acc.firstTimestamp = new Date(
        fileCreatedAtFromStats(stat) ?? stat.mtimeMs
      ).toISOString();
      acc.lastTimestamp = stat.mtime.toISOString();
    } catch {
      return null;
    }
  }

  const cwd =
    [
      workspacePath,
      typeof dataObj.cwd === "string" ? dataObj.cwd : null,
      typeof dataObj.workspaceFolder === "string"
        ? dataObj.workspaceFolder
        : null,
    ].find((candidate): candidate is string => isMeaningfulCwd(candidate)) ??
    null;

  let fileStats: fs.Stats | undefined;
  try {
    fileStats = fs.statSync(filePath);
  } catch {}

  const projectName = cwd
    ? path.basename(cwd)
    : `Copilot Chat ${sessionId.slice(0, 8)}`;

  const tokensByModel: NormalizedSession["tokensByModel"] = Object.create(null);
  if (hasTokenFields(acc.tokenFields)) {
    const key = model || "copilot-default";
    tokensByModel[key] = {
      input: acc.tokenFields.input,
      output: acc.tokenFields.output,
      cacheRead: acc.tokenFields.cacheRead,
      cacheWrite: acc.tokenFields.cacheWrite,
    };
  }

  const session = createNormalizedSession({
    sessionId: `copilot-chat-${sessionId}`,
    name: projectName,
    cwd,
    model,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp,
    userMessages: acc.userMessageCount,
    assistantMessages: acc.assistantMessageCount,
    tokensByModel: { ...tokensByModel },
    messageTimestamps: acc.messageTimestamps,
    toolUses: acc.toolUses,
    apiErrors: acc.apiErrors,
    fileModifiedAt: fileStats?.mtimeMs ?? null,
    turnDurations: acc.turnDurations,
    entrypoint: "copilot",
    thinkingBlockCount: acc.thinkingBlockCount,
    toolResultErrors: acc.toolResultErrors,
    messages: acc.normalizedMessages,
    tokenSeries: acc.tokenSeries,
    artifacts: collectArtifacts(acc.toolUses, cwd),
  });
  stampFileCreatedAt(session, fileStats);
  return session;
}

export function parseChatSessionFileGated(
  filePath: string,
  workspacePath: string | null
): Promise<NormalizedSession | null> {
  return coldReadGate.run(() => parseChatSessionFile(filePath, workspacePath));
}

export async function parseCliEventFile(
  filePath: string,
  sessionId: string
): Promise<NormalizedSession | null> {
  const scan = createParseQualityScan();
  let unknownRecords = 0;

  const acc: CliEventAccumulator = {
    cwd: null,
    model: null,
    version: null,
    firstTimestamp: null,
    lastTimestamp: null,
    userMessageCount: 0,
    assistantMessageCount: 0,
    thinkingBlockCount: 0,
    pendingTurnStartedAt: null,
    messageTimestamps: [],
    toolUses: [],
    turnDurations: [],
    apiErrors: [],
    toolResultErrors: [],
    tokenFields: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    normalizedMessages: [],
    tokenSeries: [],
  };

  const noteTs = (raw: unknown): string | null => noteTimestamp(acc, raw);

  for await (const { entry } of readJsonlLinesWithQuality(filePath, scan)) {
    if (!isRecord(entry)) {
      unknownRecords++;
      continue;
    }
    const recObj = entry;

    const ts = recObj.timestamp || recObj.ts || recObj.created_at || null;
    const iso = noteTs(ts);
    const type = String(recObj.type || recObj.event || "");
    const payload = (recObj.payload || recObj.data || recObj) as Record<
      string,
      unknown
    >;

    const handler = CLI_EVENT_HANDLERS.get(type);
    if (!handler) {
      unknownRecords++;
      continue;
    }

    const eventModel = (payload.model || recObj.model || null) as string | null;
    const cliResolvedModel = eventModel || acc.model || "copilot-default";
    const synthetic = isSyntheticModelKey(cliResolvedModel) ? true : undefined;

    handler(acc, { type, payload, iso, eventModel, synthetic });
  }

  if (!acc.firstTimestamp) {
    return null;
  }

  const tokensByModel: NormalizedSession["tokensByModel"] = Object.create(null);
  if (hasTokenFields(acc.tokenFields)) {
    const key = acc.model || "copilot-default";
    tokensByModel[key] = {
      input: acc.tokenFields.input,
      output: acc.tokenFields.output,
      cacheRead: acc.tokenFields.cacheRead,
      cacheWrite: acc.tokenFields.cacheWrite,
    };
  }

  let fileStats: fs.Stats | undefined;
  try {
    fileStats = fs.statSync(filePath);
  } catch {}

  const projectName = acc.cwd
    ? path.basename(acc.cwd)
    : `Copilot CLI ${sessionId.slice(0, 8)}`;

  const session = createNormalizedSession({
    sessionId: `copilot-cli-${sessionId}`,
    name: projectName,
    cwd: acc.cwd,
    model: acc.model,
    version: acc.version,
    startedAt: acc.firstTimestamp,
    endedAt: acc.lastTimestamp,
    userMessages: acc.userMessageCount,
    assistantMessages: acc.assistantMessageCount,
    tokensByModel: { ...tokensByModel },
    messageTimestamps: acc.messageTimestamps,
    toolUses: acc.toolUses,
    apiErrors: acc.apiErrors,
    fileModifiedAt: fileStats?.mtimeMs ?? null,
    turnDurations: acc.turnDurations,
    entrypoint: "copilot",
    thinkingBlockCount: acc.thinkingBlockCount,
    toolResultErrors: acc.toolResultErrors,
    messages: acc.normalizedMessages,
    tokenSeries: acc.tokenSeries,
    artifacts: collectArtifacts(acc.toolUses, acc.cwd),
    parseQuality: {
      totalLines: scan.totalLines,
      malformedLines: scan.malformedLines,
      truncatedFinalLine: scan.lastLineMalformed,
      ...(unknownRecords > 0 ? { unknownRecords } : {}),
    },
  });
  stampFileCreatedAt(session, fileStats);
  return session;
}
