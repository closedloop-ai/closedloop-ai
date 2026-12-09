import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import {
  isSyntheticModelKey,
  pushTurnDuration,
  safeJson,
  truncateText,
} from "../parser-utils";
import { recordToolResultFacts } from "../tool-result-facts";
import { asRecord } from "../type-guards";
import type { NormalizedMessage, NormalizedToolUse } from "../types";
import {
  asStr,
  extractText,
  type Rec,
  type RolloutAccumulator,
  type RolloutHandler,
  readCallId,
} from "./codex-accumulator";
import { mergeDiffDelta } from "./codex-diff-stats";
import { awaitRequest } from "./codex-request-binding";

const PROPOSED_PLAN_RE = /<proposed_plan>([\s\S]*?)<\/proposed_plan>/i;

const handleMessageItem: RolloutHandler = (acc, p, iso, explicitIso) => {
  const role = asStr(p.role) ?? asStr(p.author) ?? "assistant";
  const text = extractText(p.content);
  if (role === "user") {
    acc.userMessageCount++;
    if (explicitIso) {
      acc.pendingTurnStartedAt = explicitIso;
    }
    const userModel = acc.currentTurnModel ?? acc.model;
    const humanMsg: NormalizedMessage = {
      role: "human",
      timestamp: iso || acc.firstTimestamp,
      text: truncateText(text),
      model: userModel,
      ...(userModel && isSyntheticModelKey(userModel)
        ? { isSynthetic: true }
        : {}),
    };
    acc.messages.push(humanMsg);
    acc.humanMessageRefs.push({ msg: humanMsg, raw: text });
  } else {
    if (iso) {
      acc.messageTimestamps.push(iso);
    }
    pushTurnDuration(acc.turnDurations, acc.pendingTurnStartedAt, iso);
    acc.pendingTurnStartedAt = null;
    const pm = PROPOSED_PLAN_RE.exec(text);
    if (pm?.[1]?.trim()) {
      acc.plans.push({
        source: "codex-proposed-plan",
        content: pm[1].trim(),
        timestamp: iso || acc.firstTimestamp,
      });
    }
    const assistantModel = acc.currentTurnModel ?? acc.model;
    acc.messages.push({
      role: "assistant",
      timestamp: iso || acc.firstTimestamp,
      text: truncateText(text),
      model: assistantModel,
      ...(assistantModel && isSyntheticModelKey(assistantModel)
        ? { isSynthetic: true }
        : {}),
    });
  }
};

const handleReasoningItem: RolloutHandler = (acc, p, iso) => {
  acc.thinkingBlockCount++;
  const reasoningText =
    extractText(p.content) || asStr(p.text) || asStr(p.summary) || null;
  const thinkingModel = acc.currentTurnModel ?? acc.model;
  acc.messages.push({
    role: "assistant",
    timestamp: iso || acc.firstTimestamp,
    text: truncateText(reasoningText),
    model: thinkingModel,
    isThinking: true,
    ...(thinkingModel && isSyntheticModelKey(thinkingModel)
      ? { isSynthetic: true }
      : {}),
  });
};

const handleToolCallItem: RolloutHandler = (acc, p, iso) => {
  const toolName = asStr(p.name) ?? asStr(p.tool_name) ?? "function";
  const toolInput = safeJson(p.arguments == null ? p.input : p.arguments);
  const callId = readCallId(p);
  const namespace = acc.attributionEvidence ? asStr(p.namespace) : null;
  const tu: NormalizedToolUse = {
    name: toolName,
    timestamp: iso || acc.firstTimestamp,
    input: toolInput,
    ...(namespace ? { mcpNamespace: namespace } : {}),
    ...(namespace && callId ? { providerToolUseId: callId } : {}),
  };
  if (toolName === "apply_patch") {
    const rawInput =
      typeof p.arguments === "string"
        ? p.arguments
        : typeof p.input === "string"
          ? p.input
          : typeof toolInput === "string"
            ? toolInput
            : null;
    if (rawInput) {
      tu.diffDelta = mergeDiffDelta(acc, rawInput);
    }
  }
  if (callId) {
    acc.toolCallIndex.set(callId, acc.toolUses.length);
  }
  acc.toolUses.push(tu);
  awaitRequest(acc, tu);
};

const handleToolSearchCallItem: RolloutHandler = (acc, p, iso, explicitIso) => {
  handleToolCallItem(acc, { ...p, name: "tool_search" }, iso, explicitIso);
};

const handleShellCallItem: RolloutHandler = (acc, p, iso) => {
  const shellCallId = readCallId(p);
  const action = asRecord(p.action) ?? {};
  const shellTu: NormalizedToolUse = {
    name: "shell",
    timestamp: iso || acc.firstTimestamp,
    input: action.command || p.action || p.input || null,
  };
  if (shellCallId) {
    acc.toolCallIndex.set(shellCallId, acc.toolUses.length);
  }
  acc.toolUses.push(shellTu);
  awaitRequest(acc, shellTu);
};

type OutputCorrelation =
  | { kind: "by_call_id"; tool: NormalizedToolUse }
  | { kind: "duplicate" }
  | { kind: "orphan" }
  | { kind: "ambiguous_fallback"; tool: NormalizedToolUse | undefined };

export function correlateToolOutput(
  acc: RolloutAccumulator,
  callId: string | null,
  restrictToMcp: boolean
): OutputCorrelation {
  if (callId != null) {
    if (acc.completedCallIds.has(callId)) {
      return { kind: "duplicate" };
    }
    const idx = acc.toolCallIndex.get(callId);
    if (idx == null) {
      return { kind: "orphan" };
    }
    acc.completedCallIds.add(callId);
    return { kind: "by_call_id", tool: acc.toolUses[idx] };
  }
  const tool = restrictToMcp ? findLastOpenMcpTool(acc) : acc.toolUses.at(-1);
  return { kind: "ambiguous_fallback", tool };
}

function findLastOpenMcpTool(
  acc: RolloutAccumulator
): NormalizedToolUse | undefined {
  for (let i = acc.toolUses.length - 1; i >= 0; i--) {
    const tu = acc.toolUses[i];
    if (
      (tu.mcpServer != null || tu.mcpMethod != null) &&
      tu.output === undefined
    ) {
      return tu;
    }
  }
  return undefined;
}

const handleToolOutputItem: RolloutHandler = (acc, p, iso) => {
  const sawResult = (p.output ?? p.result) !== undefined;
  const out = p.output ?? p.result ?? {};
  const outRec = asRecord(out);
  const isErr = outRec
    ? outRec.success === false || outRec.is_error === true || !!outRec.error
    : false;
  const outputStr = typeof out === "string" ? out : JSON.stringify(out);
  const truncatedOutput = truncateText(outputStr);
  const outputCallId = readCallId(p);
  const correlation = correlateToolOutput(acc, outputCallId, false);
  if (correlation.kind === "orphan") {
    acc.orphanedToolOutputs++;
  } else if (correlation.kind === "ambiguous_fallback") {
    acc.ambiguousToolOutputs++;
  }
  const matchedTool =
    correlation.kind === "by_call_id"
      ? correlation.tool
      : correlation.kind === "ambiguous_fallback"
        ? correlation.tool
        : undefined;
  if (matchedTool) {
    if (sawResult && acc.attributionEvidence) {
      recordToolResultFacts(matchedTool, outputStr, isErr);
    }
    matchedTool.output = truncatedOutput;
    matchedTool.isError = isErr;
    if (sawResult) {
      matchedTool.outputFootprintTokens =
        estimateAgentComponentFootprintTokens(outputStr);
    }
  }
  if (isErr) {
    const content =
      typeof out === "string"
        ? out.slice(0, 500)
        : JSON.stringify(out).slice(0, 500);
    acc.toolResultErrors.push({ content, timestamp: iso });
  }
};

const RESPONSE_ITEM_HANDLERS = new Map<string, RolloutHandler>([
  ["message", handleMessageItem],
  ["reasoning", handleReasoningItem],
  ["function_call", handleToolCallItem],
  ["custom_tool_call", handleToolCallItem],
  ["tool_search_call", handleToolSearchCallItem],
  ["local_shell_call", handleShellCallItem],
  ["function_call_output", handleToolOutputItem],
  ["custom_tool_call_output", handleToolOutputItem],
  ["local_shell_call_output", handleToolOutputItem],
]);

export const CODEX_DECODED_RESPONSE_ITEM_TYPES: readonly string[] =
  Object.freeze([...RESPONSE_ITEM_HANDLERS.keys()]);

export function dispatchResponseItem(
  acc: RolloutAccumulator,
  p: Rec,
  iso: string | null,
  explicitIso: string | null
): void {
  acc.sawResponseItems = true;
  RESPONSE_ITEM_HANDLERS.get(asStr(p.type) ?? "")?.(acc, p, iso, explicitIso);
}
