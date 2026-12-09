import {
  isMeaningfulCwd,
  pushTurnDuration,
  safeJson,
  truncateText,
} from "../parsing/parser-utils.js";
import type { BaseSessionAccumulator } from "./copilot-session-accumulator.js";
import { extractText } from "./copilot-text.js";
import { hasTokenFields, readCopilotUsage } from "./copilot-token-fields.js";

export type CliEventAccumulator = BaseSessionAccumulator & {
  cwd: string | null;
  model: string | null;
  version: string | null;
};

export type CliEventContext = {
  type: string;
  payload: Record<string, unknown>;
  iso: string | null;
  eventModel: string | null;
  synthetic: true | undefined;
};

function handleCliSessionMeta(
  acc: CliEventAccumulator,
  { payload }: CliEventContext
): void {
  if (!acc.cwd) {
    const candidate = (payload.cwd || payload.workdir || null) as string | null;
    if (isMeaningfulCwd(candidate)) {
      acc.cwd = candidate;
    }
  }
  if (!acc.version) {
    acc.version = (payload.version || payload.cli_version || null) as
      | string
      | null;
  }
  if (!acc.model) {
    acc.model = (payload.model || null) as string | null;
  }
}

function handleCliUserMessage(
  acc: CliEventAccumulator,
  { payload, iso, eventModel, synthetic }: CliEventContext
): void {
  acc.userMessageCount++;
  if (iso) {
    acc.pendingTurnStartedAt = iso;
  }
  const userText = extractText(
    payload.content ??
      payload.message ??
      payload.text ??
      payload.prompt ??
      payload
  );
  acc.normalizedMessages.push({
    role: "human",
    timestamp: iso,
    text: truncateText(userText),
    model: eventModel,
    ...(synthetic ? { isSynthetic: true } : {}),
  });
}

function handleCliAssistantMessage(
  acc: CliEventAccumulator,
  { payload, iso, eventModel, synthetic }: CliEventContext
): void {
  acc.assistantMessageCount++;
  if (iso) {
    acc.messageTimestamps.push(iso);
  }
  pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, iso);
  acc.pendingTurnStartedAt = null;
  const assistantText = extractText(
    payload.content ??
      payload.message ??
      payload.text ??
      payload.response ??
      payload
  );
  acc.normalizedMessages.push({
    role: "assistant",
    timestamp: iso,
    text: truncateText(assistantText),
    model: eventModel,
    ...(synthetic ? { isSynthetic: true } : {}),
  });
}

function handleCliToolCall(
  acc: CliEventAccumulator,
  { payload, iso }: CliEventContext
): void {
  acc.toolUses.push({
    name: String(
      payload.name || payload.tool || payload.command || "copilot_tool"
    ),
    timestamp: iso || acc.firstTimestamp,
    input: safeJson(payload.arguments || payload.input),
  });
}

function handleCliToolResult(
  acc: CliEventAccumulator,
  { payload }: CliEventContext
): void {
  const resultName = String(payload.name || payload.tool || "copilot_tool");
  const rawContent =
    payload.content ?? payload.result ?? payload.output ?? null;
  const contentText =
    typeof rawContent === "string" ? truncateText(rawContent) : rawContent;
  const resultIsError = Boolean(
    payload.isError || payload.is_error || payload.error
  );
  const matchIdx = acc.toolUses.findLastIndex(
    (tu) => tu.name === resultName && tu.output == null
  );
  if (matchIdx >= 0) {
    if (contentText != null) {
      acc.toolUses[matchIdx].output = contentText;
    }
    if (resultIsError) {
      acc.toolUses[matchIdx].isError = true;
    }
  }
}

function handleCliUsage(
  acc: CliEventAccumulator,
  { payload, iso, eventModel }: CliEventContext
): void {
  const info = (payload.usage || payload) as Record<string, unknown>;
  const tokens = readCopilotUsage(info, "copilot.cli_usage");
  acc.tokenFields.input = tokens.input;
  acc.tokenFields.output = tokens.output;
  acc.tokenFields.cacheRead = tokens.cacheRead;
  acc.tokenFields.cacheWrite = tokens.cacheWrite;
  if (payload.model) {
    acc.model = payload.model as string;
  }

  if (iso) {
    const usageModel = eventModel || acc.model || "copilot-default";
    if (hasTokenFields(tokens)) {
      acc.tokenSeries.push({
        timestamp: iso,
        model: usageModel,
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead,
        cacheWrite: tokens.cacheWrite,
      });
    }
  }
}

function handleCliError(
  acc: CliEventAccumulator,
  { type, payload, iso }: CliEventContext
): void {
  acc.apiErrors.push({
    type: String(type),
    message: String(payload.message || payload.error || "Copilot CLI error"),
    timestamp: iso,
  });
}

function handleCliReasoning(
  acc: CliEventAccumulator,
  { iso, eventModel, synthetic }: CliEventContext
): void {
  acc.thinkingBlockCount++;
  acc.normalizedMessages.push({
    role: "assistant",
    timestamp: iso,
    text: null,
    model: eventModel,
    isThinking: true,
    ...(synthetic ? { isSynthetic: true } : {}),
  });
}

export const CLI_EVENT_HANDLERS = new Map<
  string,
  (acc: CliEventAccumulator, ctx: CliEventContext) => void
>([
  ["session_start", handleCliSessionMeta],
  ["session_created", handleCliSessionMeta],
  ["init", handleCliSessionMeta],
  ["user_message", handleCliUserMessage],
  ["user_input", handleCliUserMessage],
  ["prompt", handleCliUserMessage],
  ["assistant_message", handleCliAssistantMessage],
  ["response", handleCliAssistantMessage],
  ["completion", handleCliAssistantMessage],
  ["tool_call", handleCliToolCall],
  ["function_call", handleCliToolCall],
  ["command", handleCliToolCall],
  ["tool_result", handleCliToolResult],
  ["function_result", handleCliToolResult],
  ["command_result", handleCliToolResult],
  ["usage", handleCliUsage],
  ["token_count", handleCliUsage],
  ["metrics", handleCliUsage],
  ["error", handleCliError],
  ["api_error", handleCliError],
  ["reasoning", handleCliReasoning],
  ["thinking", handleCliReasoning],
]);
