import {
  asRecord,
  boundedStringValue,
  classifyToolKind,
  stringValue,
  toIso,
  truncateText,
} from "../parser-utils";
import { requestKeyFor } from "../request-key";
import type { NormalizedSubagent, NormalizedToolUse } from "../types";
import { claudeTranscriptEntryUuidScheme } from "../usage-dedup";
import { readClaudeUsageCounts } from "./claude-usage";
import {
  applyDiffStatsToolUseState,
  DIFF_STATS_TOOL_HANDLERS,
  isUsableDiffStatsToolInput,
} from "./diff-stats-tool-handlers";
import {
  ClaudeRecordType,
  type SessionAccumulator,
  SYNTHETIC_MODEL,
} from "./parse-claude-accumulator";
import { delegationsFromEntryToolUses } from "./parse-claude-delegations";
import {
  ASSISTANT_ATTRIBUTES,
  collectUnknownAttributes,
} from "./parse-claude-drift";
import { collectSlashCommands } from "./parse-claude-slash-commands";
import {
  deriveSidechainSubagentId,
  normalizeSidechainSubagentId,
} from "./parse-claude-subagents";
import { recordScheduledPrompt } from "./prompt-injection";

export function processAssistantRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  const message = asRecord(record.message);
  const model = stringValue(message.model);
  recordReportedModel(model, accumulator, replayed);

  const timestamp = toIso(record.timestamp);
  const textParts: string[] = [];
  for (const raw of Array.isArray(message.content) ? message.content : []) {
    processAssistantBlock(
      record,
      asRecord(raw),
      timestamp,
      model,
      textParts,
      accumulator,
      replayed
    );
  }

  accumulator.delegations.push(...delegationsFromEntryToolUses(record));

  const assistantText = textParts.join("\n");
  if (!replayed) {
    collectSlashCommands(record, assistantText, timestamp, accumulator);
    const inlinePlan = inlinePlanText(assistantText);
    if (inlinePlan) {
      recordPlan(accumulator, "claude-inline-plan", inlinePlan, timestamp);
    }
  }

  const effort = replayed ? null : boundedStringValue(record.effort);
  if (effort) {
    accumulator.efforts.add(effort);
  }

  const usage = message.usage ? asRecord(message.usage) : null;
  if (usage) {
    if (!replayed) {
      collectUsageExtras(usage, accumulator);
    }
    if (!replayed && model && model !== SYNTHETIC_MODEL) {
      ensureSidechainSubagent(record, timestamp, accumulator);
      accumulator.assistantUsageRecords.push({ entry: record, iso: timestamp });
    }
  }

  accumulator.messages.push({
    role: "assistant",
    timestamp,
    text: truncateText(assistantText),
    model,
    ...(usage ? { tokens: readClaudeUsageCounts(usage) ?? undefined } : {}),
    ...(replayed ? { isForkReplayed: true } : {}),
  });

  collectUnknownAttributes(
    ClaudeRecordType.Assistant,
    record,
    ASSISTANT_ATTRIBUTES,
    accumulator
  );
}

function collectUsageExtras(
  usage: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  const serviceTier = stringValue(usage.service_tier);
  if (serviceTier) {
    accumulator.serviceTiers.add(serviceTier);
  }
  const speed = stringValue(usage.speed);
  if (speed) {
    accumulator.speeds.add(speed);
  }
  const inferenceGeo = stringValue(usage.inference_geo);
  if (inferenceGeo && inferenceGeo !== "not_available") {
    accumulator.inferenceGeos.add(inferenceGeo);
  }
  const webSearch = asRecord(usage.server_tool_use).web_search_requests;
  if (
    typeof webSearch === "number" &&
    Number.isFinite(webSearch) &&
    webSearch > accumulator.webSearchRequests
  ) {
    accumulator.webSearchRequests = Math.trunc(webSearch);
  }
}

function processAssistantBlock(
  record: Record<string, unknown>,
  block: Record<string, unknown>,
  timestamp: string | null,
  model: string | null,
  textParts: string[],
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  if (block.type === "text" && typeof block.text === "string") {
    textParts.push(block.text);
    return;
  }
  if (block.type === "thinking") {
    if (!replayed) {
      accumulator.thinkingBlockCount++;
    }
    accumulator.messages.push({
      role: "assistant",
      timestamp,
      text: null,
      model,
      isThinking: true,
      ...(replayed ? { isForkReplayed: true } : {}),
    });
    return;
  }
  if (block.type === "tool_use" && typeof block.name === "string") {
    recordToolUse(record, block, timestamp, accumulator, replayed);
  }
}

function recordToolUse(
  record: Record<string, unknown>,
  block: Record<string, unknown>,
  timestamp: string | null,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  const subagent = replayed
    ? null
    : ensureSidechainSubagent(record, timestamp, accumulator);
  const name = block.name as string;
  const input = block.input ?? null;
  const toolUse: NormalizedToolUse = {
    name,
    kind: classifyToolKind(name),
    timestamp: timestamp ?? accumulator.startedAt,
    input,
    subagentId: subagent?.id ?? null,
    gitBranch: stringValue(record.gitBranch),
    ...(accumulator.attributionEvidence ? requestKeyOf(record) : {}),
  };

  if (replayed) {
    applyDiffStatsToolUseState(accumulator, name, input);
  } else if (isUsableDiffStatsToolInput(name, input)) {
    TOOL_USE_HANDLERS.get(name)?.(accumulator, toolUse, input);
  }

  const providerId = stringValue(block.id);
  if (providerId) {
    accumulator.toolUseIdIndex.set(providerId, accumulator.toolUses.length);
    toolUse.id = providerId;
    toolUse.providerToolUseId = providerId;
  }
  accumulator.toolUses.push(toolUse);
  if (replayed) {
    accumulator.forkReplayedToolUses.add(toolUse);
    return;
  }
  if (subagent) {
    subagent.toolUses = [...(subagent.toolUses ?? []), toolUse];
  }
}

function ensureSidechainSubagent(
  record: Record<string, unknown>,
  timestamp: string | null,
  accumulator: SessionAccumulator
): NormalizedSubagent | null {
  if (record.isSidechain !== true) {
    return null;
  }
  const id = deriveSidechainSubagentId(record);
  if (!id) {
    return null;
  }
  const providerAgentId = stringValue(record.agentId);
  const attributionAgent = stringValue(record.attributionAgent);
  const existing = accumulator.subagents.get(id);
  if (existing) {
    if (attributionAgent && !existing.rawName) {
      existing.name = attributionAgent;
      existing.rawName = attributionAgent;
      existing.normalizedName = attributionAgent;
      existing.type = attributionAgent;
    }
    return existing;
  }
  const parentId =
    providerAgentId === null && stringValue(record.uuid) !== null
      ? stringValue(record.parentUuid)
      : null;
  const subagent: NormalizedSubagent = {
    id,
    parentId,
    name: attributionAgent ?? `Claude subagent ${id.slice(0, 8)}`,
    ...(attributionAgent
      ? {
          rawName: attributionAgent,
          normalizedName: attributionAgent,
          type: attributionAgent,
        }
      : {}),
    startedAt: timestamp,
    endedAt: timestamp,
    status: "completed",
    nativeSubagentId:
      providerAgentId ?? normalizeSidechainSubagentId(id, providerAgentId),
    toolUses: [],
    metadata: {
      parentUuid: stringValue(record.parentUuid),
      providerAgentId,
    },
  };
  accumulator.subagents.set(id, subagent);
  return subagent;
}

const TOOL_USE_HANDLERS = new Map<
  string,
  (
    accumulator: SessionAccumulator,
    toolUse: NormalizedToolUse,
    input: unknown
  ) => void
>([
  [
    "Skill",
    (_accumulator, toolUse, input) => {
      const skill = asRecord(input).skill;
      if (typeof skill === "string") {
        toolUse.skillName = skill;
      }
    },
  ],
  [
    "ScheduleWakeup",
    (accumulator, toolUse, input) => {
      const prompt = asRecord(input).prompt;
      if (typeof prompt === "string" && prompt.trim().length > 0) {
        recordScheduledPrompt(accumulator, prompt.trim(), toolUse);
      }
    },
  ],
  [
    "ExitPlanMode",
    (accumulator, toolUse, input) => {
      recordPlan(
        accumulator,
        "claude-exit-plan-mode",
        asRecord(input).plan,
        toolUse.timestamp
      );
    },
  ],
  ...DIFF_STATS_TOOL_HANDLERS,
]);

function recordPlan(
  accumulator: SessionAccumulator,
  source: string,
  content: unknown,
  timestamp: string | null
): void {
  const trimmed = typeof content === "string" ? content.trim() : "";
  if (!trimmed || accumulator.seenPlanContent.has(trimmed)) {
    return;
  }
  accumulator.seenPlanContent.add(trimmed);
  accumulator.plans.push({
    source,
    content: trimmed,
    timestamp: timestamp ?? accumulator.startedAt,
  });
}

const PLAN_HEADING_RE =
  /^\s{0,3}(?:#{1,4}\s+)?(?:implementation\s+plan|plan)\s*(?:[:—–-].*)?$/im;
const PLAN_PHASE_RE = /^\s{0,3}(?:#{1,6}\s+)?(?:phase|step)\s+\d+\b/gim;

function inlinePlanText(text: string): string | null {
  if (!(text && PLAN_HEADING_RE.test(text))) {
    return null;
  }
  const phases = text.match(PLAN_PHASE_RE);
  return phases && phases.length >= 2 ? text.trim() : null;
}

function recordReportedModel(
  model: string | null,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  if (!model || model === SYNTHETIC_MODEL) {
    return;
  }
  if (replayed) {
    accumulator.replayedModel ??= model;
    return;
  }
  accumulator.model ??= model;
}

function requestKeyOf(record: { uuid?: unknown }): { requestKey?: string } {
  const uuid = stringValue(record.uuid);
  return uuid
    ? { requestKey: requestKeyFor(claudeTranscriptEntryUuidScheme, uuid) }
    : {};
}
