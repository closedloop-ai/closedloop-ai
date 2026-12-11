import { createReadStream, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { estimateAgentComponentFootprintTokens } from "@repo/api/src/types/agent-component-footprint";
import { isReplayedTranscriptEntry } from "@repo/lib/harness/claude/replayed-entry";
import { toIso, toolResultText } from "@repo/lib/harness/parser-utils";
import { requestKeyFor } from "@repo/lib/harness/request-key";
import {
  readUntypedToolResultFacts,
  type UntypedToolResultFacts,
} from "@repo/lib/harness/tool-result-facts";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { asRecord } from "../../../shared/type-guards.js";
import {
  MAX_STRINGIFIED_CHARS,
  stringifyBoundedJsonString,
  stringifyBoundedResult,
} from "./subagent-tool-serialization.js";

export type SubagentToolUseRecord = {
  agentId: string;
  sessionId: string;
  toolUseId: string | null;
  requestKey: string | null;
  toolName: string;
  timestamp: string | null;
  input: unknown;
  output: string | null;
  outputFootprintTokens: number | null;
  resultFacts: UntypedToolResultFacts | null;
  resultTimestamp: string | null;
  isError: boolean | null;
};

export type SubagentScanResult = {
  toolUses: SubagentToolUseRecord[];
  conflictedToolUseIds: string[];
};

export type SubagentToolUseAccumulator = {
  actionsById: Map<string, AccumulatedToolUse>;
  resultsById: Map<string, AccumulatedToolResult>;
  unkeyedActions: AccumulatedToolUse[];
  conflictedIds: Set<string>;
  sequence: number;
  sessionId: string;
  subagentId: string;
};

type AccumulatedToolUse = SubagentToolUseRecord & { sequence: number };

type AccumulatedToolResult = {
  output: string;
  outputFootprintTokens: number | null;
  resultFacts: UntypedToolResultFacts | null;
  resultTimestamp: string | null;
  isError: boolean | null;
};

function normalizeTimestamp(raw: unknown): string {
  return toIso(raw) ?? "";
}

export async function scanSubagentTranscriptStream(
  filePath: string,
  sessionId: string,
  subagentId: string
): Promise<SubagentScanResult> {
  try {
    statSync(filePath);
  } catch {
    return { toolUses: [], conflictedToolUseIds: [] };
  }

  const accumulator = createSubagentToolUseAccumulator(sessionId, subagentId);
  const rl = createInterface({
    input: createReadStream(filePath),
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  const seenEntryUuids = new Set<string>();
  try {
    for await (const line of rl) {
      if (!line.trim()) {
        continue;
      }
      let entry: Record<string, unknown>;
      try {
        entry = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (isReplayedTranscriptEntry(seenEntryUuids, entry)) {
        continue;
      }
      accumulateSubagentToolUseEntry(accumulator, entry);
    }
  } finally {
    rl.close();
  }

  return finalizedScanResult(accumulator);
}

export function createSubagentToolUseAccumulator(
  sessionId: string,
  subagentId: string
): SubagentToolUseAccumulator {
  return {
    actionsById: new Map(),
    resultsById: new Map(),
    unkeyedActions: [],
    conflictedIds: new Set(),
    sequence: 0,
    sessionId,
    subagentId,
  };
}

export function accumulateSubagentToolUseEntry(
  accumulator: SubagentToolUseAccumulator,
  entry: Record<string, unknown>
): void {
  for (const action of toolUsesFromEntry(accumulator, entry)) {
    addAccumulatedAction(accumulator, action);
  }
  for (const result of toolResultsFromEntry(entry)) {
    addAccumulatedResult(accumulator, result.toolUseId, result.value);
  }
}

export function finalizeSubagentToolUses(
  accumulator: SubagentToolUseAccumulator
): SubagentToolUseRecord[] {
  const accumulated = orderAccumulatedToolUses(
    [...accumulator.unkeyedActions, ...accumulator.actionsById.values()]
      .filter(
        (action) =>
          !(action.toolUseId && accumulator.conflictedIds.has(action.toolUseId))
      )
      .map((action) => joinAccumulatedResult(accumulator, action))
  );
  return accumulated.map(({ sequence: _sequence, ...toolUse }) => toolUse);
}

export function extractToolUses(
  entry: Record<string, unknown>,
  sessionId: string,
  subagentId: string
): SubagentToolUseRecord[] {
  const accumulator = createSubagentToolUseAccumulator(sessionId, subagentId);
  accumulateSubagentToolUseEntry(accumulator, entry);
  return finalizeSubagentToolUses(accumulator);
}

function toolUsesFromEntry(
  accumulator: SubagentToolUseAccumulator,
  entry: Record<string, unknown>
): AccumulatedToolUse[] {
  const timestamp = normalizeTimestamp(entry.timestamp) || null;
  const flat = extractFlatToolUse(
    entry,
    accumulator.sessionId,
    accumulator.subagentId,
    timestamp,
    accumulator.sequence
  );
  if (flat) {
    accumulator.sequence += 1;
    return [flat];
  }

  const message = asRecord(entry.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const toolUses: AccumulatedToolUse[] = [];
  for (const rawBlock of content) {
    const block = asRecord(rawBlock);
    if (block?.type !== "tool_use") {
      continue;
    }
    const toolName =
      typeof block.name === "string" && block.name.length > 0
        ? block.name
        : null;
    if (!toolName) {
      continue;
    }
    toolUses.push({
      agentId: accumulator.subagentId,
      sessionId: accumulator.sessionId,
      toolUseId: typeof block.id === "string" ? block.id : null,
      requestKey: entryRequestKey(entry),
      toolName,
      timestamp,
      input: block.input === undefined ? null : block.input,
      output: null,
      outputFootprintTokens: null,
      resultFacts: null,
      resultTimestamp: null,
      isError: null,
      sequence: accumulator.sequence,
    });
    accumulator.sequence += 1;
  }
  return toolUses;
}

function extractFlatToolUse(
  entry: Record<string, unknown>,
  sessionId: string,
  subagentId: string,
  timestamp: string | null,
  sequence: number
): AccumulatedToolUse | null {
  if (entry.type !== "tool_use" && entry.type !== "tool_result") {
    return null;
  }
  const toolName =
    typeof entry.name === "string" && entry.name.length > 0 ? entry.name : null;
  if (!toolName) {
    return null;
  }
  return {
    agentId: subagentId,
    sessionId,
    toolUseId: typeof entry.id === "string" ? entry.id : null,
    requestKey: entryRequestKey(entry),
    toolName,
    timestamp,
    input: entry.input === undefined ? null : entry.input,
    output: stringifyBoundedResult(entry.result),
    outputFootprintTokens: flatResultFootprintTokens(entry.result),
    resultFacts: flatResultFacts(entry.result, entry.is_error === true),
    resultTimestamp: null,
    isError: typeof entry.is_error === "boolean" ? entry.is_error : null,
    sequence,
  };
}

function toolResultsFromEntry(
  entry: Record<string, unknown>
): Array<{ toolUseId: string; value: AccumulatedToolResult }> {
  const message = asRecord(entry.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const resultBlocks = content.flatMap((rawBlock) => {
    const block = asRecord(rawBlock);
    return block?.type === "tool_result" ? [block] : [];
  });
  const topLevelResult = asRecord(entry.toolUseResult);
  const unambiguousTopLevelError =
    resultBlocks.length === 1 && typeof topLevelResult?.is_error === "boolean"
      ? topLevelResult.is_error
      : null;
  const resultTimestamp = normalizeTimestamp(entry.timestamp) || null;
  const results: Array<{
    toolUseId: string;
    value: AccumulatedToolResult;
  }> = [];
  for (const block of resultBlocks) {
    if (
      typeof block.tool_use_id !== "string" ||
      block.tool_use_id.length === 0
    ) {
      continue;
    }
    const isError =
      typeof block.is_error === "boolean"
        ? block.is_error
        : unambiguousTopLevelError;
    const fullText = toolResultText(block);
    results.push({
      toolUseId: block.tool_use_id,
      value: {
        output: stringifyBoundedJsonString(
          toolResultText(block, MAX_STRINGIFIED_CHARS)
        ),
        outputFootprintTokens: estimateAgentComponentFootprintTokens(fullText),
        resultFacts: readUntypedToolResultFacts(fullText, isError === true),
        resultTimestamp,
        isError,
      },
    });
  }
  return results;
}

function addAccumulatedAction(
  accumulator: SubagentToolUseAccumulator,
  action: AccumulatedToolUse
): void {
  const id = action.toolUseId;
  if (!id) {
    accumulator.unkeyedActions.push(action);
    return;
  }
  if (accumulator.conflictedIds.has(id)) {
    return;
  }
  const existing = accumulator.actionsById.get(id);
  if (!existing) {
    accumulator.actionsById.set(id, action);
    return;
  }
  const merged = mergeAccumulatedActions(existing, action);
  if (!merged) {
    accumulator.actionsById.delete(id);
    accumulator.conflictedIds.add(id);
    return;
  }
  accumulator.actionsById.set(id, merged);
}

function addAccumulatedResult(
  accumulator: SubagentToolUseAccumulator,
  id: string,
  result: AccumulatedToolResult
): void {
  if (accumulator.conflictedIds.has(id)) {
    return;
  }
  const existing = accumulator.resultsById.get(id);
  if (!existing) {
    accumulator.resultsById.set(id, result);
    return;
  }
  if (!sameAccumulatedResult(existing, result)) {
    accumulator.resultsById.delete(id);
    accumulator.actionsById.delete(id);
    accumulator.conflictedIds.add(id);
    return;
  }
  accumulator.resultsById.set(id, {
    ...existing,
    isError: existing.isError ?? result.isError,
  });
}

function joinAccumulatedResult(
  accumulator: SubagentToolUseAccumulator,
  action: AccumulatedToolUse
): AccumulatedToolUse {
  if (!action.toolUseId) {
    return action;
  }
  const result = accumulator.resultsById.get(action.toolUseId);
  if (!result) {
    return action;
  }
  return {
    ...action,
    output: result.output,
    outputFootprintTokens: result.outputFootprintTokens,
    resultFacts: result.resultFacts,
    resultTimestamp: result.resultTimestamp,
    isError: result.isError,
  };
}

function mergeAccumulatedActions(
  left: AccumulatedToolUse,
  right: AccumulatedToolUse
): AccumulatedToolUse | null {
  const sameAction =
    left.agentId === right.agentId &&
    left.sessionId === right.sessionId &&
    left.toolUseId === right.toolUseId &&
    left.toolName === right.toolName &&
    left.timestamp === right.timestamp &&
    isDeepStrictEqual(left.input, right.input);
  if (!sameAction) {
    return null;
  }
  if (
    left.output !== null &&
    right.output !== null &&
    (left.output !== right.output ||
      left.resultTimestamp !== right.resultTimestamp ||
      (left.isError === true) !== (right.isError === true))
  ) {
    return null;
  }
  const completed = left.output === null ? right : left;
  return {
    ...left,
    output: completed.output,
    outputFootprintTokens: completed.outputFootprintTokens,
    resultFacts: completed.resultFacts,
    resultTimestamp: completed.resultTimestamp,
    isError: completed.output === null ? null : completed.isError,
    sequence: Math.min(left.sequence, right.sequence),
  };
}

function sameAccumulatedResult(
  left: AccumulatedToolResult,
  right: AccumulatedToolResult
): boolean {
  return (
    left.output === right.output &&
    left.resultTimestamp === right.resultTimestamp &&
    (left.isError === true) === (right.isError === true)
  );
}

function orderAccumulatedToolUses(
  toolUses: AccumulatedToolUse[]
): AccumulatedToolUse[] {
  let latestSortableTimestamp = "";
  const sortable = toolUses
    .sort((left, right) => left.sequence - right.sequence)
    .map((toolUse) => {
      if (toolUse.timestamp) {
        latestSortableTimestamp = toolUse.timestamp;
      }
      return { sortTimestamp: latestSortableTimestamp, toolUse };
    });
  sortable.sort(
    (left, right) =>
      left.sortTimestamp.localeCompare(right.sortTimestamp) ||
      left.toolUse.sequence - right.toolUse.sequence ||
      (left.toolUse.toolUseId ?? "").localeCompare(
        right.toolUse.toolUseId ?? ""
      )
  );
  return sortable.map(({ toolUse }) => toolUse);
}

function finalizedScanResult(
  accumulator: SubagentToolUseAccumulator
): SubagentScanResult {
  return {
    toolUses: finalizeSubagentToolUses(accumulator),
    conflictedToolUseIds: [...accumulator.conflictedIds].sort(),
  };
}

function flatResultFacts(
  result: unknown,
  isError: boolean
): UntypedToolResultFacts | null {
  if (result === undefined || result === null) {
    return null;
  }
  const text = typeof result === "string" ? result : JSON.stringify(result);
  return text === undefined ? null : readUntypedToolResultFacts(text, isError);
}

function flatResultFootprintTokens(result: unknown): number | null {
  if (result === undefined || result === null) {
    return null;
  }
  const text = typeof result === "string" ? result : JSON.stringify(result);
  return text === undefined
    ? null
    : estimateAgentComponentFootprintTokens(text);
}

function entryRequestKey(entry: Record<string, unknown>): string | null {
  return typeof entry.uuid === "string" && entry.uuid.length > 0
    ? requestKeyFor(claudeTranscriptEntryUuidScheme, entry.uuid)
    : null;
}
