import { createReadStream, type Stats, statSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { isDeepStrictEqual } from "node:util";
import {
  extractDedupedUsage,
  parseJsonValue,
} from "@repo/lib/harness/claude/claude-usage";
import type { ClaudeLineageReplay } from "@repo/lib/harness/claude/fork-replay";
import {
  buildSession,
  type ClaudeParseQuality,
  type ClaudeSessionUsage,
  deriveSessionUsage,
  ownDiffStats,
  ownToolUses,
  scanTranscriptLines,
} from "@repo/lib/harness/claude/parse-claude";
import {
  ClaudeRecordType,
  createSessionAccumulator,
  type ParseSessionLogger,
  type SessionAccumulator,
} from "@repo/lib/harness/claude/parse-claude-accumulator";
import {
  type ClaudeDelegation,
  delegationFromToolUseResult,
  delegationsFromEntryToolUses,
  toolResultIdFromEntry,
} from "@repo/lib/harness/claude/parse-claude-delegations";
import { reportUnknownRecords } from "@repo/lib/harness/claude/parse-claude-drift";
import { createSidecarSubagent } from "@repo/lib/harness/claude/parse-claude-subagents";
import { isReplayedTranscriptEntry } from "@repo/lib/harness/claude/replayed-entry";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import {
  asRecord,
  classifyToolKind,
  toIso,
} from "@repo/lib/harness/parser-utils";
import { InvalidTokenCountError } from "@repo/lib/harness/token-counts";
import { selectToolResultFacts } from "@repo/lib/harness/tool-result-facts";
import type {
  NormalizedSession,
  NormalizedSubagent,
  NormalizedToolUse,
} from "@repo/lib/harness/types";
import {
  foldDedupMap,
  mergeFoldedUsage,
  takeUnfoldedUsage,
} from "@repo/lib/harness/usage-dedup";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import {
  createParseQualityScan,
  foldChildParseQuality,
  readJsonlLinesWithQuality,
} from "../engine/parse-quality-scan.js";
import { isImportableSourcePath } from "../engine/source-admission.js";
import { stampFileCreatedAt } from "../file-created-at.js";
import {
  accumulateSubagentToolUseEntry,
  createSubagentToolUseAccumulator,
  finalizeSubagentToolUses,
  type SubagentToolUseRecord,
} from "../parsing/subagent-scanner.js";
import { resolveClaudeForkLineage } from "./claude-fork-lineage.js";
import { walkSubagentTranscripts } from "./claude-home.js";
import {
  enrichSidecarSubagents,
  firstAttributionAgent,
  type SidecarSubagentPending,
} from "./claude-subagent-meta.js";
import {
  accumulateSidecarDiffStatsEntry,
  createSidecarDiffStatsPass,
  foldSidecarDiffStats,
  ownDiffFilePaths,
  parentCountedDiffToolUseIds,
  type SidecarDiffStatsContribution,
  sidecarDiffStatsFromAccumulator,
} from "./sidecar-diff-stats.js";

export async function parseSessionFile(
  filePath: string,
  logger?: ParseSessionLogger,
  onUnreadableParse?: (quality: NormalizedParseQuality) => void,
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): Promise<NormalizedSession | null> {
  const sessionId = path.basename(filePath, ".jsonl");
  const lineageReplay = parsePolicy.attributionEvidence
    ? await forkLineageOf(filePath, logger)
    : undefined;

  const input = createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({
    input,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  const accumulator = createSessionAccumulator({
    collectDiagnostics: logger !== undefined,
    ...(lineageReplay ? { lineageReplay } : {}),
    attributionEvidence: parsePolicy.attributionEvidence,
  });
  let parseQuality: ClaudeParseQuality;
  try {
    parseQuality = await scanTranscriptLines(rl, accumulator);
  } finally {
    rl.close();
    input.destroy();
  }

  reportUnknownRecords(accumulator, logger);

  if (!accumulator.startedAt) {
    onUnreadableParse?.(parseQuality);
    return null;
  }

  const usage = deriveSessionUsage(accumulator);
  const pendingAgents: SidecarSubagentPending[] = [];
  const diffStats = await processAgentFiles(filePath, accumulator, {
    usage,
    parseQuality,
    pendingAgents,
  });

  const fileStats = readFileStats(filePath);
  const session = buildSession(accumulator, {
    sessionId,
    parseQuality,
    usage,
    diffStats,
    fileModifiedAt: fileStats?.mtimeMs ?? null,
  });
  stampFileCreatedAt(session, fileStats);

  enrichSidecarSubagents(session, pendingAgents, accumulator.delegations);

  return session;
}

async function processAgentFiles(
  filePath: string,
  accumulator: SessionAccumulator,
  session: AgentFileMergeTarget
): Promise<NormalizedSession["diffStats"]> {
  const sessionDir = path.dirname(filePath);
  const sessionId = path.basename(filePath, ".jsonl");
  const agentDir = path.join(sessionDir, sessionId, "subagents");

  let agentFiles: Array<{ agentFile: string; agentId: string }> = [];
  try {
    agentFiles = walkSubagentTranscripts(agentDir)
      .filter((entry) => isImportableSourcePath(entry.filePath, [sessionDir]))
      .map((entry) => ({ agentFile: entry.filePath, agentId: entry.relId }));
  } catch {}

  const ownParentToolUses = ownToolUses(accumulator);
  const countedDiffToolUseIds = parentCountedDiffToolUseIds(ownParentToolUses);
  const parentDiffFilePaths = ownDiffFilePaths(ownParentToolUses);
  const contributions: SidecarDiffStatsContribution[] = [];

  for (const { agentFile, agentId } of agentFiles) {
    try {
      await processAgentFile(agentFile, agentId, sessionId, accumulator, {
        ...session,
        countedDiffToolUseIds,
        contributions,
      });
    } catch (error) {
      if (error instanceof InvalidTokenCountError) {
        throw error;
      }
    }
  }

  return foldSidecarDiffStats(
    ownDiffStats(accumulator),
    parentDiffFilePaths,
    contributions
  );
}

type AgentFileMergeTarget = {
  usage: ClaudeSessionUsage;
  parseQuality: { totalLines: number; malformedLines: number };
  pendingAgents: SidecarSubagentPending[];
};

async function processAgentFile(
  agentFile: string,
  agentId: string,
  sessionId: string,
  accumulator: SessionAccumulator,
  target: AgentFileMergeTarget & {
    countedDiffToolUseIds: Set<string>;
    contributions: SidecarDiffStatsContribution[];
  }
): Promise<void> {
  const read = await readAgentFile(
    agentFile,
    agentId,
    sessionId,
    target.countedDiffToolUseIds,
    accumulator.attributionEvidence
  );
  accumulator.delegations.push(...read.delegations);

  foldChildParseQuality(target.parseQuality, read);

  const dedupedUsage = extractDedupedUsage(read.entries, agentId);
  const ownUsage = foldDedupMap(dedupedUsage);
  mergeFoldedUsage(
    target.usage,
    foldDedupMap(takeUnfoldedUsage(dedupedUsage, target.usage.billedKeys))
  );
  target.contributions.push(read.diffStats);

  const existing = accumulator.subagents.get(agentId);
  const agent =
    existing ?? createSidecarSubagent(agentId, accumulator.startedAt);
  const toolUseMerge = mergeAgentToolUses(agent, read.toolUses);
  const conflictedIds = new Set([
    ...read.conflictedToolUseIds,
    ...toolUseMerge.conflictedIds,
  ]);
  agent.toolUses = toolUseMerge.toolUses.filter(
    (toolUse) => !(toolUse.id && conflictedIds.has(toolUse.id))
  );
  if (conflictedIds.size > 0) {
    for (let index = accumulator.toolUses.length - 1; index >= 0; index--) {
      const toolUseId = accumulator.toolUses[index]?.id;
      if (toolUseId && conflictedIds.has(toolUseId)) {
        accumulator.toolUses.splice(index, 1);
      }
    }
    reindexToolUses(accumulator.toolUseIdIndex, accumulator.toolUses);
  }
  agent.tokensByModel = ownUsage.tokensByModel;
  agent.tokenSeries = ownUsage.tokenSeries;
  if (!existing) {
    accumulator.subagents.set(agentId, agent);
  }

  target.pendingAgents.push({
    subagent: agent,
    subFile: agentFile,
    attributionAgent: firstAttributionAgent(read.entries),
  });
}

async function readAgentFile(
  agentFile: string,
  agentId: string,
  sessionId: string,
  countedDiffToolUseIds: Set<string>,
  attributionEvidence: boolean
): Promise<{
  entries: Array<{ entry: Record<string, unknown>; iso: string | null }>;
  toolUses: NormalizedToolUse[];
  delegations: ClaudeDelegation[];
  diffStats: SidecarDiffStatsContribution;
  totalLines: number;
  malformedLines: number;
  truncatedFinalLine: boolean;
  conflictedToolUseIds: string[];
}> {
  const entries: Array<{
    entry: Record<string, unknown>;
    iso: string | null;
  }> = [];
  const toolUseAccumulator = createSubagentToolUseAccumulator(
    sessionId,
    agentId
  );
  const delegations: ClaudeDelegation[] = [];
  const seenEntryUuids = new Set<string>();
  const diffPass = createSidecarDiffStatsPass(countedDiffToolUseIds);
  const scan = createParseQualityScan();
  for await (const { entry } of readJsonlLinesWithQuality(agentFile, scan)) {
    if (isReplayedTranscriptEntry(seenEntryUuids, entry)) {
      continue;
    }
    if (
      entry.type === ClaudeRecordType.Assistant &&
      asRecord(entry.message).usage
    ) {
      entries.push({ entry, iso: toIso(entry.timestamp) });
    }
    accumulateSubagentToolUseEntry(toolUseAccumulator, entry);
    accumulateSidecarDiffStatsEntry(diffPass, entry);
    delegations.push(...delegationsFromEntryToolUses(entry));
    const fromResult = delegationFromToolUseResult(
      toolResultIdFromEntry(entry),
      entry.toolUseResult
    );
    if (fromResult) {
      delegations.push(fromResult);
    }
  }
  return {
    entries,
    delegations,
    toolUses: finalizeSubagentToolUses(toolUseAccumulator).map((toolUse) =>
      normalizedAgentToolUse(toolUse, attributionEvidence)
    ),
    conflictedToolUseIds: [...toolUseAccumulator.conflictedIds].sort(),
    diffStats: sidecarDiffStatsFromAccumulator(diffPass.acc),
    totalLines: scan.totalLines,
    malformedLines: scan.malformedLines,
    truncatedFinalLine: scan.lastLineMalformed,
  };
}

function mergeAgentToolUses(
  agent: NormalizedSubagent,
  toolUses: readonly NormalizedToolUse[]
): { toolUses: NormalizedToolUse[]; conflictedIds: ReadonlySet<string> } {
  const merged = [...(agent.toolUses ?? [])];
  const indexById = new Map<string, number>();
  const conflictedIds = new Set<string>();
  for (const [index, toolUse] of merged.entries()) {
    if (toolUse.id) {
      indexById.set(toolUse.id, index);
    }
  }
  for (const toolUse of toolUses) {
    if (toolUse.id) {
      if (conflictedIds.has(toolUse.id)) {
        continue;
      }
      const existingIndex = indexById.get(toolUse.id);
      if (existingIndex !== undefined) {
        const reconciled = reconcileAgentToolUse(
          merged[existingIndex],
          toolUse
        );
        if (reconciled) {
          merged[existingIndex] = reconciled;
        } else {
          merged.splice(existingIndex, 1);
          conflictedIds.add(toolUse.id);
          reindexToolUses(indexById, merged);
        }
        continue;
      }
      indexById.set(toolUse.id, merged.length);
    }
    merged.push(toolUse);
  }
  return { toolUses: merged, conflictedIds };
}

function reconcileAgentToolUse(
  inline: NormalizedToolUse,
  sidecar: NormalizedToolUse
): NormalizedToolUse | null {
  if (!areToolUseIdentitiesCompatible(inline, sidecar)) {
    return null;
  }
  const output = reconcileCompletionValue(inline.output, sidecar.output);
  const resultTimestamp = reconcileCompletionValue(
    inline.resultTimestamp ?? undefined,
    sidecar.resultTimestamp ?? undefined
  );
  const isError = reconcileCompletionError(inline, sidecar);
  if (output.conflict || resultTimestamp.conflict || isError.conflict) {
    return null;
  }
  if (output.value !== undefined) {
    inline.output = output.value;
    if (sidecar.outputFootprintTokens !== undefined) {
      inline.outputFootprintTokens ??= sidecar.outputFootprintTokens;
    }
  }
  if (resultTimestamp.value !== undefined) {
    inline.resultTimestamp = resultTimestamp.value;
  }
  if (isError.value !== undefined) {
    inline.isError = isError.value;
  }
  return inline;
}

function reconcileCompletionError(
  inline: NormalizedToolUse,
  sidecar: NormalizedToolUse
): { conflict: boolean; value: boolean | undefined } {
  const inlineCompleted = inline.output !== undefined;
  const sidecarCompleted = sidecar.output !== undefined;
  if (inlineCompleted && sidecarCompleted) {
    const inlineError = inline.isError === true;
    const sidecarError = sidecar.isError === true;
    if (inlineError !== sidecarError) {
      return { conflict: true, value: undefined };
    }
    return {
      conflict: false,
      value: inline.isError ?? sidecar.isError,
    };
  }
  if (inlineCompleted) {
    return { conflict: false, value: inline.isError };
  }
  if (sidecarCompleted) {
    return { conflict: false, value: sidecar.isError };
  }
  return reconcileCompletionValue(inline.isError, sidecar.isError);
}

function areToolUseIdentitiesCompatible(
  inline: NormalizedToolUse,
  sidecar: NormalizedToolUse
): boolean {
  const identityPairs: ReadonlyArray<readonly [unknown, unknown]> = [
    [inline.id, sidecar.id],
    [inline.name, sidecar.name],
    [inline.rawName, sidecar.rawName],
    [inline.normalizedName, sidecar.normalizedName],
    [inline.kind, sidecar.kind],
    [inline.timestamp, sidecar.timestamp],
    [inline.input, sidecar.input],
    [inline.mcpServer, sidecar.mcpServer],
    [inline.mcpMethod, sidecar.mcpMethod],
    [inline.skillName, sidecar.skillName],
    [inline.diffDelta, sidecar.diffDelta],
    [inline.definitionSnapshot, sidecar.definitionSnapshot],
    [inline.gitBranch, sidecar.gitBranch],
    [inline.subagentId, sidecar.subagentId],
  ];
  return identityPairs.every(([left, right]) => {
    if (left === null || left === undefined) {
      return true;
    }
    if (right === null || right === undefined) {
      return true;
    }
    return isDeepStrictEqual(left, right);
  });
}

function reconcileCompletionValue<T>(
  left: T | undefined,
  right: T | undefined
): { conflict: boolean; value: T | undefined } {
  if (left === undefined) {
    return { conflict: false, value: right };
  }
  if (right === undefined) {
    return { conflict: false, value: left };
  }
  return isDeepStrictEqual(left, right)
    ? { conflict: false, value: left }
    : { conflict: true, value: undefined };
}

function reindexToolUses(
  indexById: Map<string, number>,
  toolUses: readonly NormalizedToolUse[]
): void {
  indexById.clear();
  for (const [index, toolUse] of toolUses.entries()) {
    if (toolUse.id) {
      indexById.set(toolUse.id, index);
    }
  }
}

function normalizedAgentToolUse(
  toolUse: SubagentToolUseRecord,
  attributionEvidence: boolean
): NormalizedToolUse {
  const input = scannedToolInput(toolUse);
  const skill = toolUse.toolName === "Skill" ? asRecord(input).skill : null;
  return {
    ...(toolUse.toolUseId ? { id: toolUse.toolUseId } : {}),
    ...(attributionEvidence && toolUse.requestKey
      ? { requestKey: toolUse.requestKey }
      : {}),
    name: toolUse.toolName,
    kind: classifyToolKind(toolUse.toolName),
    ...(typeof skill === "string" ? { skillName: skill } : {}),
    timestamp: toIso(toolUse.timestamp),
    input,
    ...(toolUse.output === null
      ? {}
      : { output: parseJsonValue(toolUse.output) }),
    ...(toolUse.outputFootprintTokens === null
      ? {}
      : { outputFootprintTokens: toolUse.outputFootprintTokens }),
    ...(toolUse.resultTimestamp === null
      ? {}
      : { resultTimestamp: toIso(toolUse.resultTimestamp) }),
    ...(toolUse.isError === null ? {} : { isError: toolUse.isError }),
    ...(attributionEvidence && toolUse.resultFacts !== null
      ? selectToolResultFacts({ name: toolUse.toolName }, toolUse.resultFacts)
      : {}),
    subagentId: toolUse.agentId,
  };
}

function scannedToolInput(toolUse: SubagentToolUseRecord): unknown {
  return toolUse.input === null ? undefined : toolUse.input;
}

function readFileStats(filePath: string): Stats | undefined {
  try {
    return statSync(filePath);
  } catch {
    return;
  }
}

async function forkLineageOf(
  filePath: string,
  logger: ParseSessionLogger | undefined
): Promise<ClaudeLineageReplay | undefined> {
  try {
    return await resolveClaudeForkLineage(filePath);
  } catch (error) {
    logger?.(
      `fork lineage unavailable for ${path.basename(filePath)}: ${error instanceof Error ? error.message : String(error)}`
    );
    return undefined;
  }
}
