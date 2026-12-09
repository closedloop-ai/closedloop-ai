import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import {
  asRecord,
  stringValue,
  toIso,
  toolResultText,
  truncateText,
} from "../parser-utils";
import { recordToolResultFacts } from "../tool-result-facts";
import { captureDiffStatsReadResult } from "./diff-stats-tool-handlers";
import {
  ClaudeRecordType,
  type SessionAccumulator,
  TOOL_RESULT_ERROR_MAX_CHARS,
} from "./parse-claude-accumulator";
import {
  CLAUDE_DELEGATION_TOOL_NAMES,
  delegationFromToolUseResult,
} from "./parse-claude-delegations";
import {
  collectUnknownAttributes,
  USER_ATTRIBUTES,
} from "./parse-claude-drift";
import { extractModelSwitchLabel } from "./parse-claude-model-switch-label";
import { collectSlashCommands } from "./parse-claude-slash-commands";
import {
  isAutomatedPromptInjection,
  isLocalCommandStdout,
} from "./prompt-injection";

export function processUserRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  const { text, hasToolResult } = readUserContent(record, accumulator);
  const timestamp = toIso(record.timestamp);
  const toolResultOnly = hasToolResult && text.trim().length === 0;

  if (
    toolResultOnly ||
    isSyntheticUserRecord(record) ||
    isAutomatedPromptInjection(accumulator, text)
  ) {
    if (isLocalCommandStdout(text)) {
      accumulator.messages.push({
        role: "system",
        timestamp,
        text: truncateText(text),
        ...(replayed ? { isForkReplayed: true } : {}),
      });
      accumulator.modelSwitchLabel =
        extractModelSwitchLabel(text) ?? accumulator.modelSwitchLabel;
    }
  } else {
    pushHumanTurn(accumulator, timestamp, text, replayed);
    if (!replayed) {
      collectSlashCommands(record, text, timestamp, accumulator);
    }
  }

  const toolUseResult = replayed ? {} : asRecord(record.toolUseResult);
  if (toolUseResult.is_error) {
    accumulator.toolResultErrors.push({
      content: errorContent(toolUseResult.content),
      timestamp,
    });
  }

  collectUnknownAttributes(
    ClaudeRecordType.User,
    record,
    USER_ATTRIBUTES,
    accumulator
  );
}

function readUserContent(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): {
  text: string;
  hasToolResult: boolean;
} {
  const content = asRecord(record.message).content;
  let hasToolResult = false;
  for (const raw of Array.isArray(content) ? content : []) {
    const block = asRecord(raw);
    if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
      hasToolResult = true;
      applyToolResult(record, block, accumulator);
    }
  }
  return { text: contentBlockText(content), hasToolResult };
}

function applyToolResult(
  record: Record<string, unknown>,
  block: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  const index = accumulator.toolUseIdIndex.get(block.tool_use_id as string);
  const toolUse = index === undefined ? undefined : accumulator.toolUses[index];
  if (!toolUse) {
    const orphan = delegationFromToolUseResult(
      stringValue(block.tool_use_id),
      record.toolUseResult
    );
    if (orphan) {
      accumulator.delegations.push(orphan);
    }
    return;
  }
  const resultText = toolResultText(block);
  if (accumulator.attributionEvidence) {
    recordToolResultFacts(toolUse, resultText, block.is_error === true);
  }
  toolUse.output = truncateText(resultText);
  if (resultText !== null && resultText !== undefined) {
    toolUse.outputFootprintTokens =
      estimateAgentComponentFootprintTokens(resultText);
  }
  if (block.is_error) {
    toolUse.isError = true;
  }
  if (!block.is_error && toolUse.name === "Read") {
    captureDiffStatsReadResult(accumulator, toolUse.input, resultText);
  }
  const resultTimestamp = toIso(record.timestamp);
  if (resultTimestamp) {
    toolUse.resultTimestamp = resultTimestamp;
  }

  if (CLAUDE_DELEGATION_TOOL_NAMES.has(toolUse.name)) {
    const delegation = delegationFromToolUseResult(
      stringValue(block.tool_use_id) ?? toolUse.id ?? null,
      record.toolUseResult,
      toolUse.input
    );
    if (delegation) {
      accumulator.delegations.push(delegation);
    }
  }
}

function isSyntheticUserRecord(record: Record<string, unknown>): boolean {
  if (record.isMeta === true || record.isCompactSummary === true) {
    return true;
  }
  return !isHumanOrigin(record.origin);
}

function errorContent(content: unknown): string {
  const text =
    typeof content === "string" ? content : JSON.stringify(content ?? "");
  return text.slice(0, TOOL_RESULT_ERROR_MAX_CHARS);
}

export function isHumanOrigin(origin: unknown): boolean {
  const kind = asRecord(origin).kind;
  if (typeof kind === "string" && kind.length > 0) {
    return kind === "human";
  }
  return true;
}

export function pushHumanTurn(
  accumulator: SessionAccumulator,
  timestamp: string | null,
  text: string,
  replayed: boolean
): void {
  if (!replayed) {
    accumulator.userMessageCount++;
  }
  accumulator.messages.push({
    role: "human",
    timestamp,
    text: truncateText(text),
    ...(replayed ? { isForkReplayed: true } : {}),
  });
}

export function contentBlockText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  const parts: string[] = [];
  for (const raw of Array.isArray(content) ? content : []) {
    const block = asRecord(raw);
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}
