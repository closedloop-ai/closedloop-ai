import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import { pushTurnDuration, truncateText } from "../parser-utils";
import { InvalidTokenCountError } from "../token-counts";
import { recordToolResultFacts } from "../tool-result-facts";
import { asRecord } from "../type-guards";
import type { CodexRateLimitWindow, NormalizedToolUse } from "../types";
import {
  asNonNegInt,
  asStr,
  CODEX_FALLBACK_MODEL,
  type Rec,
  type RolloutAccumulator,
  type RolloutHandler,
  readCallId,
} from "./codex-accumulator";
import { mergeDiffDelta } from "./codex-diff-stats";
import {
  MCP_TOOL_CALL_ITEM_TYPE,
  recordMcpToolCallItem,
} from "./codex-mcp-tool-call-item";
import {
  dropPendingUsage,
  recordTokenUsageRecord,
  takeUsageIdentity,
} from "./codex-request-binding";
import { correlateToolOutput } from "./codex-response-item-handlers";
import { CODEX_AUTO_REVIEW_LABEL } from "./codex-session-meta";
import {
  type CodexTokenTotals,
  codexUsageSnapshotIdentity,
  computeTokenDeltas,
  readCodexLastTokenSnapshot,
  readCodexTokenTotals,
} from "./codex-token-usage";
import {
  recordUserMessageItem,
  USER_MESSAGE_ITEM_TYPE,
} from "./codex-user-message-item";

const handleItemCompletedEvent: RolloutHandler = (acc, p, iso) => {
  const item = asRecord(p.item);
  if (acc.attributionEvidence && item?.type === MCP_TOOL_CALL_ITEM_TYPE) {
    recordMcpToolCallItem(acc, item, p, iso);
    return;
  }
  if (acc.attributionEvidence && item?.type === USER_MESSAGE_ITEM_TYPE) {
    recordUserMessageItem(acc, item);
    return;
  }
  if (
    item &&
    item.type === "Plan" &&
    typeof item.text === "string" &&
    item.text.trim()
  ) {
    acc.plans.push({
      source: "codex-plan-item",
      content: item.text,
      timestamp: iso || acc.firstTimestamp,
    });
  }
};

const handleUserMessageEvent: RolloutHandler = (acc, p, _iso, explicitIso) => {
  acc.userMessageCount++;
  if (explicitIso) {
    acc.pendingTurnStartedAt = explicitIso;
  }
  acc.emUserCount++;
  const text = asStr(p.message);
  if (text) {
    const key = text.trim();
    acc.emUserTexts.set(key, (acc.emUserTexts.get(key) ?? 0) + 1);
  }
};

const handleAgentMessageEvent: RolloutHandler = (acc, p, iso) => {
  if (asStr(p.type) === "agent_message") {
    if (iso) {
      acc.messageTimestamps.push(iso);
    }
    pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, iso);
    acc.pendingTurnStartedAt = null;
  }
};

const handleAgentReasoningEvent: RolloutHandler = (acc, p) => {
  if (asStr(p.type) === "agent_reasoning") {
    acc.thinkingBlockCount++;
  }
};

function extractEventModel(
  acc: RolloutAccumulator,
  p: Rec,
  info: Rec
): string | null {
  const turnCtx = asRecord(p.turn_context);
  const m =
    (turnCtx && asStr(turnCtx.model)) || asStr(info.model) || asStr(p.model);
  if (m && m !== CODEX_AUTO_REVIEW_LABEL) {
    acc.model = m;
  }
  return m;
}

function captureModelContextWindow(acc: RolloutAccumulator, source: Rec): void {
  const contextWindow = asNonNegInt(source.model_context_window);
  if (contextWindow !== null) {
    acc.modelContextWindow = contextWindow;
  }
}

const handleTaskStartedEvent: RolloutHandler = (acc, p) => {
  captureModelContextWindow(acc, p);
};

function asFiniteNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function readCodexRateLimitWindow(v: unknown): CodexRateLimitWindow | null {
  const w = asRecord(v);
  if (!w) {
    return null;
  }
  const window: CodexRateLimitWindow = {
    used_percent: asFiniteNum(w.used_percent) ?? asFiniteNum(w.used_percentage),
    window_minutes: asFiniteNum(w.window_minutes),
    resets_at: asFiniteNum(w.resets_at),
  };
  if (
    window.used_percent === null &&
    window.window_minutes === null &&
    window.resets_at === null
  ) {
    return null;
  }
  return window;
}

type CodexRateLimitsRead =
  | { kind: "absent" }
  | {
      kind: "valid";
      primary: CodexRateLimitWindow | null;
      secondary: CodexRateLimitWindow | null;
    }
  | { kind: "malformed" };

function readCodexRateLimits(info: Rec, p: Rec): CodexRateLimitsRead {
  const rawBlock = info.rate_limits ?? p.rate_limits;
  if (rawBlock === undefined || rawBlock === null) {
    return { kind: "absent" };
  }
  const block = asRecord(rawBlock);
  if (!block) {
    return { kind: "malformed" };
  }
  const primary = readCodexRateLimitWindow(block.primary);
  const secondary = readCodexRateLimitWindow(block.secondary);
  if (primary || secondary) {
    return { kind: "valid", primary, secondary };
  }
  const primaryPresent = block.primary !== undefined && block.primary !== null;
  const secondaryPresent =
    block.secondary !== undefined && block.secondary !== null;
  if (primaryPresent || secondaryPresent) {
    return { kind: "malformed" };
  }
  return { kind: "absent" };
}

function applyCodexRateLimits(
  acc: RolloutAccumulator,
  read: CodexRateLimitsRead
): boolean {
  if (read.kind === "absent") {
    return false;
  }
  if (read.kind === "malformed") {
    return true;
  }
  const prev = acc.codexRateLimits;
  acc.codexRateLimits = {
    primary: read.primary ?? prev?.primary ?? null,
    secondary: read.secondary ?? prev?.secondary ?? null,
  };
  return false;
}

const handleTokenCountEvent: RolloutHandler = (acc, p, iso) => {
  const info = asRecord(p.info) ?? asRecord(p.token_count_info) ?? p;
  if (applyCodexRateLimits(acc, readCodexRateLimits(info, p))) {
    acc.malformedRateLimits++;
  }
  const totals =
    asRecord(info.total_token_usage) ??
    asRecord(info.totalTokenUsage) ??
    asRecord(info.total);
  const m = extractEventModel(acc, p, info);
  captureModelContextWindow(acc, info);
  if (!totals) {
    return;
  }
  let current: CodexTokenTotals;
  try {
    current = readCodexTokenTotals(totals, "codex.current");
  } catch (error) {
    if (error instanceof InvalidTokenCountError) {
      return;
    }
    throw error;
  }
  const identity = codexUsageSnapshotIdentity(m ?? acc.model, current);
  if (acc.forkReplayMatching && acc.replayedUsageIdentities?.has(identity)) {
    acc.previousTotals = totals;
    dropPendingUsage(acc);
    return;
  }
  acc.forkReplayMatching = false;
  if (current.reasoningOutput > acc.reasoningOutputTokens) {
    acc.reasoningOutputTokens = current.reasoningOutput;
  }
  acc.assistantMessageCount++;
  acc.tokenEventTimestamps.push(iso);
  acc.reasoningOutputSnapshots.push(current.reasoningOutput);
  const delta = computeTokenDeltas(current, acc.previousTotals);
  acc.previousTotals = totals;

  const eventInferred = !(m ?? acc.model);
  const eventModel = m ?? acc.model ?? CODEX_FALLBACK_MODEL;

  const lastSnapshot = readCodexLastTokenSnapshot(info, eventModel, iso, delta);
  if (lastSnapshot) {
    acc.codexLastTokenUsage.push(lastSnapshot);
  }

  const hasTokens =
    delta.input || delta.output || delta.cacheRead || delta.cacheWrite;
  if (!iso && hasTokens) {
    const d = acc.deferredTokenDelta;
    acc.deferredTokenDelta = {
      input: d ? d.input + delta.input : delta.input,
      output: d ? d.output + delta.output : delta.output,
      cacheRead: d ? d.cacheRead + delta.cacheRead : delta.cacheRead,
      cacheWrite: d ? d.cacheWrite + delta.cacheWrite : delta.cacheWrite,
    };
  } else if (iso && hasTokens) {
    const deferred = acc.deferredTokenDelta;
    acc.deferredTokenDelta = null;
    const sourceIdentity = takeUsageIdentity(acc);
    acc.tokenSeries.push({
      timestamp: iso,
      model: eventModel,
      input: delta.input + (deferred?.input ?? 0),
      output: delta.output + (deferred?.output ?? 0),
      cacheRead: delta.cacheRead + (deferred?.cacheRead ?? 0),
      cacheWrite: delta.cacheWrite + (deferred?.cacheWrite ?? 0),
      ...(eventInferred ? { inferred: true } : {}),
      ...(sourceIdentity ? { sourceIdentity } : {}),
    });
  } else if (!hasTokens) {
    dropPendingUsage(acc);
  }
};

const handleTokenUsageRecord: RolloutHandler = (acc, p) => {
  if (acc.attributionEvidence) {
    recordTokenUsageRecord(acc, p);
  }
};

const handleErrorEvent: RolloutHandler = (acc, p, iso) => {
  acc.apiErrors.push({
    type: asStr(p.type) ?? "error",
    message:
      (typeof p.message === "string" && p.message) ||
      asStr(p.error) ||
      "Codex error",
    timestamp: iso,
  });
};

const handleToolBeginFallbackEvent: RolloutHandler = (acc, p, iso) => {
  if (acc.sawResponseItems) {
    return;
  }
  const et = asStr(p.type);
  if (et === "mcp_tool_call_begin") {
    const invocation = asRecord(p.invocation);
    const server =
      asStr(p.server) ??
      asStr(p.mcp_server) ??
      (invocation ? asStr(invocation.server) : null) ??
      undefined;
    const method =
      asStr(p.method) ??
      asStr(p.tool) ??
      asStr(p.tool_name) ??
      (invocation ? asStr(invocation.tool) : null) ??
      undefined;
    const displayName =
      server && method
        ? `${server}__${method}`
        : (method ?? server ?? "mcp_tool");
    acc.toolUses.push({
      name: displayName,
      timestamp: iso || acc.firstTimestamp,
      input:
        p.arguments ??
        p.input ??
        (invocation ? invocation.arguments : null) ??
        null,
      mcpServer: server,
      mcpMethod: method,
    });
    const beginCallId = readCallId(p);
    if (beginCallId) {
      acc.toolCallIndex.set(beginCallId, acc.toolUses.length - 1);
    }
  } else if (et === "patch_apply_begin") {
    const patchInput =
      typeof p.changes === "string"
        ? p.changes
        : typeof p.patch === "string"
          ? p.patch
          : typeof p.arguments === "string"
            ? p.arguments
            : null;
    const tu: NormalizedToolUse = {
      name: "apply_patch",
      timestamp: iso || acc.firstTimestamp,
      input: p.changes ?? p.patch ?? p.arguments ?? null,
    };
    if (patchInput) {
      tu.diffDelta = mergeDiffDelta(acc, patchInput);
    }
    acc.toolUses.push(tu);
  } else {
    acc.toolUses.push({
      name: "shell",
      timestamp: iso || acc.firstTimestamp,
      input: p.command ?? p.arguments ?? null,
    });
  }
};

function isMcpSynthesizedTool(tool: NormalizedToolUse): boolean {
  return tool.mcpServer != null || tool.mcpMethod != null;
}

const handleMcpToolCallEndEvent: RolloutHandler = (acc, p, iso) => {
  const out = p.output ?? p.result ?? undefined;
  const outRec = asRecord(out);
  const isErr = outRec
    ? outRec.success === false || outRec.is_error === true || !!outRec.error
    : false;
  const endCallId = readCallId(p);
  const correlation = correlateToolOutput(acc, endCallId, true);
  if (correlation.kind === "by_call_id") {
    if (isMcpSynthesizedTool(correlation.tool)) {
      if (out !== undefined && correlation.tool.output === undefined) {
        const outputStr = typeof out === "string" ? out : JSON.stringify(out);
        if (acc.attributionEvidence) {
          recordToolResultFacts(correlation.tool, outputStr, isErr);
        }
        correlation.tool.output = truncateText(outputStr);
        correlation.tool.isError = isErr;
        correlation.tool.outputFootprintTokens =
          estimateAgentComponentFootprintTokens(outputStr);
      }
    } else if (endCallId != null) {
      acc.completedCallIds.delete(endCallId);
    }
  } else if (correlation.kind === "orphan") {
    acc.orphanedToolOutputs++;
  } else if (correlation.kind === "ambiguous_fallback") {
    acc.ambiguousToolOutputs++;
    if (correlation.tool && out !== undefined) {
      const outputStr = typeof out === "string" ? out : JSON.stringify(out);
      if (acc.attributionEvidence) {
        recordToolResultFacts(correlation.tool, outputStr, isErr);
      }
      correlation.tool.output = truncateText(outputStr);
      correlation.tool.isError = isErr;
      correlation.tool.outputFootprintTokens =
        estimateAgentComponentFootprintTokens(outputStr);
    }
  }
  if (isErr) {
    const content =
      typeof out === "string"
        ? out.slice(0, 500)
        : JSON.stringify(out ?? {}).slice(0, 500);
    acc.toolResultErrors.push({ content, timestamp: iso });
  }
};

const handleCompactedRecord: RolloutHandler = (acc, _p, iso) => {
  acc.compactions.push({ uuid: null, timestamp: iso });
  acc.pendingCompactedEchoes++;
};

const handleContextCompactedEvent: RolloutHandler = (acc, _p, iso) => {
  if (acc.pendingCompactedEchoes > 0) {
    acc.pendingCompactedEchoes--;
    return;
  }
  acc.compactions.push({ uuid: null, timestamp: iso });
};

const EVENT_HANDLERS = new Map<string, RolloutHandler>([
  ["item_completed", handleItemCompletedEvent],
  ["user_message", handleUserMessageEvent],
  ["agent_message", handleAgentMessageEvent],
  ["agent_message_delta", handleAgentMessageEvent],
  ["agent_reasoning", handleAgentReasoningEvent],
  ["agent_reasoning_section_break", handleAgentReasoningEvent],
  ["token_count", handleTokenCountEvent],
  ["token_usage_record", handleTokenUsageRecord],
  ["task_started", handleTaskStartedEvent],
  ["compacted", handleCompactedRecord],
  ["context_compacted", handleContextCompactedEvent],
  ["error", handleErrorEvent],
  ["stream_error", handleErrorEvent],
  ["exec_command_begin", handleToolBeginFallbackEvent],
  ["patch_apply_begin", handleToolBeginFallbackEvent],
  ["mcp_tool_call_begin", handleToolBeginFallbackEvent],
  ["mcp_tool_call_end", handleMcpToolCallEndEvent],
]);

export const CODEX_DECODED_EVENT_MSG_TYPES: readonly string[] = Object.freeze([
  ...EVENT_HANDLERS.keys(),
]);

export function dispatchEvent(
  acc: RolloutAccumulator,
  p: Rec,
  iso: string | null,
  explicitIso: string | null
): void {
  const et = asStr(p.type);
  if (!et) {
    return;
  }
  EVENT_HANDLERS.get(et)?.(acc, p, iso, explicitIso);
}
