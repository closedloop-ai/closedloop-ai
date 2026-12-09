import {
  applyDiffStatsToolUse,
  applyDiffStatsToolUseState,
  captureDiffStatsReadResult,
  createDiffStatsAccumulator,
  DIFF_STATS_TOOL_NAMES,
  type DiffStatsAccumulator,
  isUsableDiffStatsToolInput,
} from "@repo/lib/harness/claude/diff-stats-tool-handlers";
import { asRecord } from "@repo/lib/harness/parser-utils";
import type { NormalizedDiffStats } from "@repo/lib/harness/types";

export type SidecarDiffStatsContribution = {
  linesAdded: number;
  linesRemoved: number;
  filePaths: ReadonlySet<string>;
};

export function accumulateSidecarDiffStatsEntry(
  pass: SidecarDiffStatsPass,
  entry: Record<string, unknown>
): void {
  const message = asRecord(entry.message);
  const content = Array.isArray(message.content) ? message.content : [];
  for (const rawBlock of content) {
    const block = asRecord(rawBlock);
    if (block.type === "tool_use") {
      applyToolUseBlock(pass, block);
      continue;
    }
    if (block.type === "tool_result") {
      applyToolResultBlock(pass.acc, block, pass.toolInputByUseId);
    }
  }
}

function applyToolUseBlock(
  pass: SidecarDiffStatsPass,
  block: Record<string, unknown>
): void {
  if (typeof block.name !== "string") {
    return;
  }
  const toolUseId = typeof block.id === "string" ? block.id : null;
  const toolInput = block.input ?? null;
  if (toolUseId && pass.countedDiffToolUseIds.has(toolUseId)) {
    applyDiffStatsToolUseState(pass.acc, block.name, toolInput);
  } else {
    const counted = applyDiffStatsToolUse(pass.acc, block.name, toolInput);
    if (counted && toolUseId) {
      pass.countedDiffToolUseIds.add(toolUseId);
    }
  }
  if (block.name === "Read" && toolUseId) {
    pass.toolInputByUseId.set(toolUseId, toolInput);
  }
}

function applyToolResultBlock(
  acc: DiffStatsAccumulator,
  block: Record<string, unknown>,
  toolInputByUseId: Map<string, unknown>
): void {
  if (block.is_error === true || typeof block.tool_use_id !== "string") {
    return;
  }
  const readInput = toolInputByUseId.get(block.tool_use_id);
  if (readInput === undefined) {
    return;
  }
  toolInputByUseId.delete(block.tool_use_id);
  const resultText = toolResultText(block.content);
  if (resultText !== null) {
    captureDiffStatsReadResult(acc, readInput, resultText);
  }
}

function toolResultText(content: unknown): string | null {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return null;
  }
  const parts: string[] = [];
  for (const rawPart of content) {
    const part = asRecord(rawPart);
    if (part.type === "text" && typeof part.text === "string") {
      parts.push(part.text);
    }
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

export type SidecarDiffStatsPass = {
  acc: DiffStatsAccumulator;
  toolInputByUseId: Map<string, unknown>;
  countedDiffToolUseIds: Set<string>;
};

export function createSidecarDiffStatsPass(
  countedDiffToolUseIds: Set<string>
): SidecarDiffStatsPass {
  return {
    acc: createDiffStatsAccumulator(),
    toolInputByUseId: new Map<string, unknown>(),
    countedDiffToolUseIds,
  };
}

export function sidecarDiffStatsFromAccumulator(
  acc: DiffStatsAccumulator
): SidecarDiffStatsContribution {
  return {
    linesAdded: acc.totalAdded,
    linesRemoved: acc.totalRemoved,
    filePaths: acc.diffFiles,
  };
}

export function foldSidecarDiffStats(
  parentDiffStats: NormalizedDiffStats | null,
  ownFilePaths: ReadonlySet<string>,
  contributions: readonly SidecarDiffStatsContribution[]
): NormalizedDiffStats | null {
  let addedFromSidecars = 0;
  let removedFromSidecars = 0;
  const unionPaths = new Set<string>(ownFilePaths);
  for (const contribution of contributions) {
    addedFromSidecars += contribution.linesAdded;
    removedFromSidecars += contribution.linesRemoved;
    for (const filePath of contribution.filePaths) {
      unionPaths.add(filePath);
    }
  }
  const linesAdded = (parentDiffStats?.linesAdded ?? 0) + addedFromSidecars;
  const linesRemoved =
    (parentDiffStats?.linesRemoved ?? 0) + removedFromSidecars;
  const newSidecarPaths = Math.max(0, unionPaths.size - ownFilePaths.size);
  const filesChanged = (parentDiffStats?.filesChanged ?? 0) + newSidecarPaths;
  if (filesChanged === 0) {
    return parentDiffStats;
  }
  return { filesChanged, linesAdded, linesRemoved };
}

export function ownDiffFilePaths(
  toolUses: ReadonlyArray<{ name: string; input?: unknown }>
): ReadonlySet<string> {
  const paths = new Set<string>();
  for (const toolUse of toolUses) {
    if (
      !(
        DIFF_STATS_TOOL_NAMES.has(toolUse.name) &&
        isUsableDiffStatsToolInput(toolUse.name, toolUse.input)
      )
    ) {
      continue;
    }
    const filePath = asRecord(toolUse.input).file_path;
    if (typeof filePath === "string") {
      paths.add(filePath);
    }
  }
  return paths;
}

export function parentCountedDiffToolUseIds(
  toolUses: ReadonlyArray<{ name: string; id?: string; input?: unknown }>
): Set<string> {
  const ids = new Set<string>();
  for (const toolUse of toolUses) {
    if (
      toolUse.id &&
      DIFF_STATS_TOOL_NAMES.has(toolUse.name) &&
      isUsableDiffStatsToolInput(toolUse.name, toolUse.input)
    ) {
      ids.add(toolUse.id);
    }
  }
  return ids;
}
