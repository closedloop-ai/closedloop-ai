import {
  buildHarnessLaunchAttribution,
  type HarnessLaunchAttribution,
  MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS,
} from "../launch-attribution";
import {
  asRecord,
  baseName,
  boundedStringValue,
  collectArtifacts,
  countValue,
  isMeaningfulCwd,
  stringValue,
  toIso,
} from "../parser-utils";
import type { TranscriptEntryObserver } from "../transcript-entry-observer";
import type {
  NormalizedCompaction,
  NormalizedSession,
  NormalizedSkillUse,
  NormalizedToolUse,
} from "../types";
import { createNormalizedSession, emptyUsageExtras } from "../types";
import { foldDedupMap } from "../usage-dedup";
import { extractDedupedUsage } from "./claude-usage";
import { attachComponentUsage } from "./component-usage-attribution";
import {
  forkParentSessionId,
  isForkReplayedRecord,
  isLineageReplayedRecord,
} from "./fork-replay";
import {
  API_ERROR_MAX_CHARS,
  ClaudeRecordType,
  createSessionAccumulator,
  type ParseSessionLogger,
  type SessionAccumulator,
} from "./parse-claude-accumulator";
import { processAssistantRecord } from "./parse-claude-assistant";
import {
  attachDefinitionSnapshot,
  deriveSkills,
} from "./parse-claude-definitions";
import { applyDelegationToSubagent } from "./parse-claude-delegations";
import {
  countUnknownRecordType,
  reportUnknownRecords,
} from "./parse-claude-drift";
import {
  processAiTitleRecord,
  processAttachmentRecord,
  processFileHistorySnapshotRecord,
  processLastPromptRecord,
  processModeRecord,
  processPermissionModeRecord,
  processPrLinkRecord,
  processQueueOperationRecord,
  processSystemRecord,
  processWorktreeStateRecord,
} from "./parse-claude-metadata";
import { normalizeSidechainSubagentId } from "./parse-claude-subagents";
import { processUserRecord } from "./parse-claude-user";
import { isReplayedTranscriptEntry } from "./replayed-entry";

const UNDECODED_RECORD_TYPES: ReadonlySet<string> = new Set<string>([
  ClaudeRecordType.Relocated,
  ClaudeRecordType.AgentSetting,
  ClaudeRecordType.AgentName,
  ClaudeRecordType.CustomTitle,
  ClaudeRecordType.FileHistoryDelta,
  ClaudeRecordType.AtisLatch,
  ClaudeRecordType.BridgeSession,
  ClaudeRecordType.FrameLink,
  ClaudeRecordType.ArtifactCommentMonitor,
  ClaudeRecordType.ArtifactAutoreactLedger,
]);

function processRecord(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  const replayed =
    isForkReplayedRecord(record) ||
    isLineageReplayedRecord(record, accumulator.lineageReplay);
  collectSessionAttributes(record, accumulator, replayed);

  const type = stringValue(record.type);

  switch (type) {
    case ClaudeRecordType.Assistant:
      processAssistantRecord(record, accumulator, replayed);
      break;
    case ClaudeRecordType.User:
      processUserRecord(record, accumulator, replayed);
      break;
    case ClaudeRecordType.Attachment:
      processAttachmentRecord(record, accumulator, replayed);
      break;
    case ClaudeRecordType.AiTitle:
      processAiTitleRecord(record, accumulator);
      break;
    case ClaudeRecordType.LastPrompt:
      processLastPromptRecord(record, accumulator);
      break;
    case ClaudeRecordType.Mode:
      processModeRecord(record, accumulator);
      break;
    case ClaudeRecordType.PermissionMode:
      processPermissionModeRecord(record, accumulator);
      break;
    case ClaudeRecordType.PrLink:
      processPrLinkRecord(record, accumulator, replayed);
      break;
    case ClaudeRecordType.FileHistorySnapshot:
      processFileHistorySnapshotRecord(record, accumulator);
      break;
    case ClaudeRecordType.System:
      processSystemRecord(record, accumulator, replayed);
      break;
    case ClaudeRecordType.QueueOperation:
      processQueueOperationRecord(record, accumulator);
      break;
    case ClaudeRecordType.WorktreeState:
      processWorktreeStateRecord(record, accumulator);
      break;
    default:
      if (type === null || !UNDECODED_RECORD_TYPES.has(type)) {
        countUnknownRecordType(record, accumulator);
      }
      break;
  }

  attachDefinitionSnapshot(record, accumulator);
}

function collectSessionAttributes(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  accumulator.observedRecordCount += 1;

  accumulator.forkParentSessionId ??=
    forkParentSessionId(record) ??
    (replayed ? (accumulator.lineageReplay?.parentSessionId ?? null) : null);

  if (!accumulator.cwd) {
    const cwd = stringValue(record.cwd);
    if (isMeaningfulCwd(cwd)) {
      accumulator.cwd = cwd;
    }
  }
  accumulator.version ??= stringValue(record.version);
  accumulator.slug ??= stringValue(record.slug);
  accumulator.gitBranch ??= stringValue(record.gitBranch);
  accumulator.entrypoint ??= stringValue(record.entrypoint);
  accumulator.permissionMode ??= stringValue(record.permissionMode);
  const recordType = stringValue(record.type);
  if (recordType === null || !UNDECODED_RECORD_TYPES.has(recordType)) {
    accumulator.sessionKind ??= boundedStringValue(record.sessionKind);
  }

  const attributionSkill = replayed
    ? null
    : stringValue(record.attributionSkill);
  if (
    attributionSkill &&
    attributionSkill.length <= MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS
  ) {
    if (accumulator.firstAttributionSkill === null) {
      accumulator.firstAttributionSkill = attributionSkill;
      accumulator.firstAttributionSkillRecordIndex =
        accumulator.observedRecordCount;
    }
    accumulator.attributionSkills.add(attributionSkill);
  }
  if (!replayed) {
    accumulator.firstPromptSource ??= stringValue(record.promptSource);
  }

  const teamName = stringValue(record.teamName);
  if (teamName) {
    accumulator.teams.add(teamName);
  }

  collectRecordFaults(record, accumulator, replayed);

  const timestamp = toIso(record.timestamp);
  if (!timestamp) {
    if (record.timestamp !== undefined && record.timestamp !== null) {
      accumulator.unreadableTimestamps += 1;
    }
    return;
  }
  widenSpan(accumulator, timestamp, replayed);
}

function widenSpan(
  accumulator: SessionAccumulator,
  timestamp: string,
  replayed: boolean
): void {
  if (replayed) {
    if (
      !accumulator.replayedStartedAt ||
      timestamp < accumulator.replayedStartedAt
    ) {
      accumulator.replayedStartedAt = timestamp;
    }
    if (
      !accumulator.replayedEndedAt ||
      timestamp > accumulator.replayedEndedAt
    ) {
      accumulator.replayedEndedAt = timestamp;
    }
    return;
  }
  if (!accumulator.startedAt || timestamp < accumulator.startedAt) {
    accumulator.startedAt = timestamp;
  }
  if (!accumulator.endedAt || timestamp > accumulator.endedAt) {
    accumulator.endedAt = timestamp;
  }
}

function collectRecordFaults(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator,
  replayed: boolean
): void {
  if (replayed) {
    return;
  }
  const timestamp = toIso(record.timestamp);

  if (record.isCompactSummary) {
    accumulator.compactions.push({
      uuid: stringValue(record.uuid),
      timestamp: toIso(record.timestamp),
    });
  }

  collectCompactBoundary(record, accumulator);

  if (record.isApiErrorMessage) {
    const content = asRecord(record.message).content;
    const first = asRecord(Array.isArray(content) ? content[0] : undefined);
    accumulator.apiErrors.push({
      type: stringValue(record.error) ?? "unknown_error",
      message:
        typeof first.text === "string"
          ? first.text.slice(0, API_ERROR_MAX_CHARS)
          : "Unknown error",
      timestamp,
    });
  }

  const message = asRecord(record.message ?? record);
  if (message.type === "error" && message.error) {
    const error = asRecord(message.error);
    accumulator.apiErrors.push({
      type: stringValue(error.type) ?? "unknown_error",
      message: stringValue(error.message) ?? "Unknown API error",
      timestamp,
    });
  }
}

function deriveSessionName(
  accumulator: SessionAccumulator,
  sessionId: string
): string {
  const shortId = sessionId.slice(0, 8);
  if (!accumulator.cwd) {
    return accumulator.slug ?? `Session ${shortId}`;
  }
  const project = baseName(accumulator.cwd);
  return accumulator.slug
    ? `${project} (${accumulator.slug})`
    : `${project} - ${shortId}`;
}

export type ClaudeParseQuality = {
  totalLines: number;
  malformedLines: number;
  truncatedFinalLine: boolean;
};

export type ClaudeSessionUsage = {
  tokensByModel: NormalizedSession["tokensByModel"];
  tokenSeries: NormalizedSession["tokenSeries"];
  messageTimestamps: string[];
  assistantMessages: number;
  billedKeys: Set<string>;
};

export async function scanTranscriptLines(
  lines: AsyncIterable<string> | Iterable<string>,
  accumulator: SessionAccumulator,
  onEntries?: TranscriptEntryObserver
): Promise<ClaudeParseQuality> {
  const seenEntryUuids = new Set<string>();
  let totalLines = 0;
  let malformedLines = 0;
  let lastLineMalformed = false;
  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    totalLines++;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      malformedLines++;
      lastLineMalformed = true;
      continue;
    }
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      malformedLines++;
      lastLineMalformed = false;
      continue;
    }
    const record = parsed as Record<string, unknown>;
    lastLineMalformed = false;
    if (isReplayedTranscriptEntry(seenEntryUuids, record)) {
      continue;
    }
    processRecord(record, accumulator);
    onEntries?.(accumulator);
  }
  if (!accumulator.startedAt && accumulator.replayedStartedAt) {
    accumulator.startedAt = accumulator.replayedStartedAt;
    accumulator.endedAt = accumulator.replayedEndedAt;
  }
  accumulator.model ??= accumulator.replayedModel;
  return { totalLines, malformedLines, truncatedFinalLine: lastLineMalformed };
}

export function deriveSessionUsage(
  accumulator: SessionAccumulator
): ClaudeSessionUsage {
  const dedupedUsage = extractDedupedUsage(accumulator.assistantUsageRecords);
  const usage = foldDedupMap(dedupedUsage);
  const messageTimestamps: string[] = [];
  for (const entry of dedupedUsage.values()) {
    if (entry.firstTs) {
      messageTimestamps.push(entry.firstTs);
    }
  }
  return {
    tokensByModel: usage.tokensByModel,
    tokenSeries: usage.tokenSeries,
    messageTimestamps,
    assistantMessages: dedupedUsage.size,
    billedKeys: new Set(dedupedUsage.keys()),
  };
}

export function ownDiffStats(
  accumulator: SessionAccumulator
): NormalizedSession["diffStats"] {
  if (accumulator.diffFiles.size === 0) {
    return null;
  }
  return {
    filesChanged: accumulator.diffFiles.size,
    linesAdded: accumulator.totalAdded,
    linesRemoved: accumulator.totalRemoved,
  };
}

export function buildSession(
  accumulator: SessionAccumulator,
  options: {
    sessionId: string;
    parseQuality: ClaudeParseQuality;
    usage: ClaudeSessionUsage;
    diffStats: NormalizedSession["diffStats"];
    fileModifiedAt?: number | null;
  }
): NormalizedSession {
  for (const delegation of accumulator.delegations) {
    if (!delegation.agentId) {
      continue;
    }
    const spawned = accumulator.subagents.get(
      normalizeSidechainSubagentId(delegation.agentId, delegation.agentId)
    );
    if (spawned) {
      applyDelegationToSubagent(spawned, delegation);
    }
  }

  const modelIsFallback =
    accumulator.model === null && accumulator.modelSwitchLabel !== null;

  const claudeLaunchAttribution = buildHarnessLaunchAttribution({
    ...claudeSkillAttributionParts(accumulator),
    ...(accumulator.firstPromptSource
      ? { promptSource: accumulator.firstPromptSource }
      : {}),
  });

  const skills = deriveSessionSkills(accumulator);
  attachComponentUsage(
    skills,
    accumulator.slashCommands,
    accumulator.assistantUsageRecords
  );

  return createNormalizedSession({
    sessionId: options.sessionId,
    name:
      accumulator.aiTitle ?? deriveSessionName(accumulator, options.sessionId),
    cwd: accumulator.cwd,
    version: accumulator.version,
    slug: accumulator.slug,
    gitBranch: accumulator.gitBranch,
    startedAt: accumulator.startedAt,
    endedAt: accumulator.endedAt,
    permissionMode: accumulator.permissionMode,
    entrypoint: accumulator.entrypoint ?? "claude",
    model: accumulator.model ?? accumulator.modelSwitchLabel,
    ...(modelIsFallback ? { modelIsFallback: true } : {}),
    ...(claudeLaunchAttribution
      ? { harnessLaunchAttribution: claudeLaunchAttribution }
      : {}),
    ...(accumulator.forkParentSessionId
      ? { claudeForkedFromSessionId: accumulator.forkParentSessionId }
      : {}),
    fileModifiedAt: options.fileModifiedAt ?? null,
    userMessages: accumulator.userMessageCount,
    messages: accumulator.messages,
    slashCommands: accumulator.slashCommands,
    toolResultErrors: accumulator.toolResultErrors,
    thinkingBlockCount: accumulator.thinkingBlockCount,
    assistantMessages: options.usage.assistantMessages,
    tokensByModel: options.usage.tokensByModel,
    tokenSeries: options.usage.tokenSeries,
    messageTimestamps: options.usage.messageTimestamps,
    usageExtras: {
      ...emptyUsageExtras(),
      service_tiers: [...accumulator.serviceTiers],
      speeds: [...accumulator.speeds],
      inference_geos: [...accumulator.inferenceGeos],
      web_search_requests: accumulator.webSearchRequests,
      ...(accumulator.efforts.size === 0
        ? {}
        : { efforts: [...accumulator.efforts] }),
    },
    teams: [...accumulator.teams],
    toolUses: ownToolUses(accumulator),
    subagents: [...accumulator.subagents.values()],
    diffStats: options.diffStats,
    turnDurations: accumulator.turnDurations,
    apiErrors: accumulator.apiErrors,
    compactions: mergeCompactionMetadata(accumulator),
    ...(accumulator.worktreeEntries.size === 0
      ? {}
      : { worktreeEntries: [...accumulator.worktreeEntries.values()] }),
    ...(accumulator.sessionKind === null
      ? {}
      : { sessionKind: accumulator.sessionKind }),
    hooks: accumulator.hooks,
    prLinks: accumulator.prLinks,
    plans: accumulator.plans,
    skills,
    artifacts: collectArtifacts(ownToolUses(accumulator), accumulator.cwd),
    parseQuality:
      accumulator.malformedPrLinkNumbers > 0
        ? {
            ...options.parseQuality,
            malformedPrLinkNumbers: accumulator.malformedPrLinkNumbers,
          }
        : options.parseQuality,
  });
}

export async function parseClaudeTranscript(
  lines: AsyncIterable<string> | Iterable<string>,
  options: {
    sessionId: string;
    logger?: ParseSessionLogger;
    attributionEvidence?: boolean;
    onEntries?: TranscriptEntryObserver;
  }
): Promise<NormalizedSession | null> {
  const accumulator = createSessionAccumulator({
    collectDiagnostics: options.logger !== undefined,
    attributionEvidence: options.attributionEvidence,
  });
  const parseQuality = await scanTranscriptLines(
    lines,
    accumulator,
    options.onEntries
  );
  reportUnknownRecords(accumulator, options.logger);
  if (!accumulator.startedAt) {
    return null;
  }
  return buildSession(accumulator, {
    sessionId: options.sessionId,
    parseQuality,
    usage: deriveSessionUsage(accumulator),
    diffStats: ownDiffStats(accumulator),
  });
}

function deriveSessionSkills(
  accumulator: SessionAccumulator
): NormalizedSkillUse[] {
  const own = ownToolUses(accumulator);
  const ownSet = new Set(own);
  const skills = deriveSkills(own);
  for (const agent of accumulator.subagents.values()) {
    const merged = (agent.toolUses ?? []).filter(
      (toolUse) => !ownSet.has(toolUse)
    );
    skills.push(...deriveSkills(merged));
  }
  return skills;
}

function claudeSkillAttributionParts(
  accumulator: SessionAccumulator
): Pick<
  HarnessLaunchAttribution,
  | "firstAttributedSkill"
  | "observedSkillCount"
  | "firstAttributedRecordIndex"
  | "observedRecordCount"
> {
  const skill = accumulator.firstAttributionSkill;
  const recordIndex = accumulator.firstAttributionSkillRecordIndex;
  if (skill === null || recordIndex === null) {
    return {};
  }
  return {
    firstAttributedSkill: skill,
    observedSkillCount: accumulator.attributionSkills.size,
    firstAttributedRecordIndex: recordIndex,
    observedRecordCount: accumulator.observedRecordCount,
  };
}

const COMPACT_BOUNDARY_SUBTYPE = "compact_boundary";

const COMPACT_METADATA_COUNTS = [
  "preTokens",
  "postTokens",
  "cumulativeDroppedTokens",
  "durationMs",
] as const;

function collectCompactBoundary(
  record: Record<string, unknown>,
  accumulator: SessionAccumulator
): void {
  if (stringValue(record.subtype) !== COMPACT_BOUNDARY_SUBTYPE) {
    return;
  }
  const metadata = asRecord(record.compactMetadata);
  const anchor = stringValue(asRecord(metadata.preservedSegment).anchorUuid);
  if (anchor === null) {
    return;
  }
  accumulator.compactMetadataByAnchor.set(
    anchor,
    compactMetadataScalars(metadata)
  );
}

function mergeCompactionMetadata(
  accumulator: SessionAccumulator
): NormalizedCompaction[] {
  return accumulator.compactions.map((compaction) => {
    const scalars =
      compaction.uuid === null
        ? undefined
        : accumulator.compactMetadataByAnchor.get(compaction.uuid);
    return scalars === undefined ? compaction : { ...compaction, ...scalars };
  });
}

function compactMetadataScalars(
  metadata: Record<string, unknown>
): Partial<NormalizedCompaction> {
  const scalars: Partial<NormalizedCompaction> = {};
  const trigger = stringValue(metadata.trigger);
  if (trigger !== null) {
    scalars.trigger = trigger;
  }
  for (const key of COMPACT_METADATA_COUNTS) {
    const count = countValue(metadata[key]);
    if (count !== null) {
      scalars[key] = count;
    }
  }
  return scalars;
}

export function ownToolUses(
  accumulator: SessionAccumulator
): NormalizedToolUse[] {
  if (accumulator.forkReplayedToolUses.size === 0) {
    return accumulator.toolUses;
  }
  return accumulator.toolUses.filter(
    (toolUse) => !accumulator.forkReplayedToolUses.has(toolUse)
  );
}
