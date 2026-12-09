import type {
  AgentSessionDetail,
  SyncedAgentSessionAgent,
} from "@repo/api/src/types/agent-session";
import type { TranscriptAvailabilitySummary } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import {
  MAIN_TRANSCRIPT_FILE_KEY,
  SUBAGENT_FILE_KEY_PREFIX,
  transcriptFileLabel,
} from "./session-transcript-href";

export const SUBAGENT_TRANSCRIPT_INLINE_LIMIT = 1;

export const SubagentTranscriptState = {
  Unavailable: "unavailable",
  None: "none",
  Present: "present",
} as const;

export type SubagentTranscriptState =
  (typeof SubagentTranscriptState)[keyof typeof SubagentTranscriptState];

const READABLE_AVAILABILITY: ReadonlySet<TranscriptAvailability> = new Set([
  TranscriptAvailability.Available,
  TranscriptAvailability.Stale,
]);

export type SubagentTranscriptSummary = {
  state: SubagentTranscriptState;
  mainFiles: TranscriptAvailabilitySummary[];
  subagentFiles: TranscriptAvailabilitySummary[];
  otherFiles: TranscriptAvailabilitySummary[];
  readableCount: number;
  reportedSubagentCount: number | null;
  missingTranscriptCount: number;
  excessTranscriptCount: number;
  pendingCount: number;
  unavailableCount: number;
  shouldCollapse: boolean;
};

export function resolveSubagentCount(
  session: Pick<AgentSessionDetail, "agentCount"> & {
    agents?: readonly SyncedAgentSessionAgent[];
  }
): number | null {
  const { agentCount, agents } = session;
  if (!Number.isFinite(agentCount) || agentCount < 1) {
    return null;
  }
  if (agents && agents.length === Math.trunc(agentCount)) {
    return agents.filter((agent) => !isSessionMainAgent(agent)).length;
  }
  return Math.max(Math.trunc(agentCount) - 1, 0);
}

export function isSessionMainAgent(agent: SyncedAgentSessionAgent): boolean {
  return (
    agent.type === "main" && !agent.subagentType && !agent.parentExternalAgentId
  );
}

export function sortSubagentTranscriptFiles(
  files: readonly TranscriptAvailabilitySummary[],
  labels?: ReadonlyMap<string, string>
): TranscriptAvailabilitySummary[] {
  return [...files].sort((left, right) =>
    subagentChipSortKey(left, labels).localeCompare(
      subagentChipSortKey(right, labels),
      undefined,
      { numeric: true, sensitivity: "base" }
    )
  );
}

function subagentChipSortKey(
  file: TranscriptAvailabilitySummary,
  labels: ReadonlyMap<string, string> | undefined
): string {
  return labels?.get(file.fileKey) ?? transcriptFileLabel(file.fileKey);
}

export function buildSubagentTranscriptSummary({
  files,
  labels,
  reportedSubagentCount,
}: {
  files: readonly TranscriptAvailabilitySummary[] | undefined;
  labels?: ReadonlyMap<string, string>;
  reportedSubagentCount: number | null;
}): SubagentTranscriptSummary {
  if (!files) {
    return {
      state: SubagentTranscriptState.Unavailable,
      mainFiles: [],
      subagentFiles: [],
      otherFiles: [],
      readableCount: 0,
      reportedSubagentCount,
      missingTranscriptCount: 0,
      excessTranscriptCount: 0,
      pendingCount: 0,
      unavailableCount: 0,
      shouldCollapse: false,
    };
  }

  const mainFiles: TranscriptAvailabilitySummary[] = [];
  const sidechains: TranscriptAvailabilitySummary[] = [];
  const otherFiles: TranscriptAvailabilitySummary[] = [];
  for (const file of files) {
    if (file.fileKey === MAIN_TRANSCRIPT_FILE_KEY) {
      mainFiles.push(file);
    } else if (file.fileKey.startsWith(SUBAGENT_FILE_KEY_PREFIX)) {
      sidechains.push(file);
    } else {
      otherFiles.push(file);
    }
  }
  const subagentFiles = sortSubagentTranscriptFiles(sidechains, labels);
  const readableCount = subagentFiles.filter((file) =>
    READABLE_AVAILABILITY.has(file.availability)
  ).length;
  const pendingCount = subagentFiles.filter(
    (file) => file.availability === TranscriptAvailability.UploadPending
  ).length;
  const unavailableCount = subagentFiles.length - readableCount - pendingCount;

  return {
    state:
      subagentFiles.length > 0
        ? SubagentTranscriptState.Present
        : SubagentTranscriptState.None,
    mainFiles,
    subagentFiles,
    otherFiles,
    readableCount,
    reportedSubagentCount,
    missingTranscriptCount:
      reportedSubagentCount === null
        ? 0
        : Math.max(reportedSubagentCount - subagentFiles.length, 0),
    excessTranscriptCount:
      reportedSubagentCount === null
        ? 0
        : Math.max(readableCount - reportedSubagentCount, 0),
    pendingCount,
    unavailableCount,
    shouldCollapse: subagentFiles.length > SUBAGENT_TRANSCRIPT_INLINE_LIMIT,
  };
}

const CAPTION_SEPARATOR = " · ";

const COUNT_CLAUSE_JOIN = ", ";

export function subagentTranscriptReconciliation(
  summary: SubagentTranscriptSummary
): string | null {
  const parts: string[] = [];
  const countClause = subagentCountReconciliation(summary);
  if (countClause) {
    parts.push(countClause);
  }
  if (summary.pendingCount > 0) {
    parts.push(`${summary.pendingCount} still uploading`);
  }
  if (summary.unavailableCount > 0) {
    parts.push(`${summary.unavailableCount} unavailable`);
  }
  return parts.length > 0 ? parts.join(CAPTION_SEPARATOR) : null;
}

function subagentCountReconciliation(
  summary: SubagentTranscriptSummary
): string | null {
  const reported = summary.reportedSubagentCount;
  const readable = summary.readableCount;
  if (reported === null || readable === reported) {
    return null;
  }
  return `${reported} ${plural("subagent", reported)}${COUNT_CLAUSE_JOIN}${readable} ${plural("transcript", readable)} available`;
}

function plural(noun: string, count: number): string {
  return count === 1 ? noun : `${noun}s`;
}

export function shouldShowSubagentFileCount(
  summary: SubagentTranscriptSummary
): boolean {
  return subagentCountReconciliation(summary) === null;
}

export function hasUnreadableSubagentTranscripts(
  summary: SubagentTranscriptSummary
): boolean {
  return summary.pendingCount + summary.unavailableCount > 0;
}

export function buildSubagentTranscriptLabels({
  files,
  agents,
}: {
  files: readonly TranscriptAvailabilitySummary[];
  agents: readonly SyncedAgentSessionAgent[] | undefined;
}): Map<string, string> {
  const labels = new Map<string, string>();
  if (!agents?.length) {
    return labels;
  }
  const byExternalId = new Map(
    agents.map((agent) => [agent.externalAgentId, agent])
  );
  const candidates = new Map<string, string>();
  const claimCounts = new Map<string, number>();
  for (const file of files) {
    if (!file.fileKey.startsWith(SUBAGENT_FILE_KEY_PREFIX)) {
      continue;
    }
    const agent = byExternalId.get(
      file.fileKey.slice(SUBAGENT_FILE_KEY_PREFIX.length)
    );
    const candidate = agent?.subagentType?.trim() || agent?.name?.trim();
    if (!candidate) {
      continue;
    }
    candidates.set(file.fileKey, candidate);
    claimCounts.set(candidate, (claimCounts.get(candidate) ?? 0) + 1);
  }
  return disambiguateSubagentLabels(candidates, claimCounts);
}

const SHORT_AGENT_ID_LENGTH = 6;

function shortAgentId(fileKey: string): string {
  const id = fileKey.slice(SUBAGENT_FILE_KEY_PREFIX.length);
  return id.length <= SHORT_AGENT_ID_LENGTH
    ? id
    : id.slice(-SHORT_AGENT_ID_LENGTH);
}

function disambiguateSubagentLabels(
  candidates: ReadonlyMap<string, string>,
  claimCounts: ReadonlyMap<string, number>
): Map<string, string> {
  const shortened = new Map<string, string>();
  const shortenedCounts = new Map<string, number>();
  for (const [fileKey, candidate] of candidates) {
    const label =
      claimCounts.get(candidate) === 1
        ? candidate
        : `${candidate} ${shortAgentId(fileKey)}`;
    shortened.set(fileKey, label);
    shortenedCounts.set(label, (shortenedCounts.get(label) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const [fileKey, label] of shortened) {
    labels.set(
      fileKey,
      shortenedCounts.get(label) === 1
        ? label
        : `${candidates.get(fileKey)} ${fileKey.slice(SUBAGENT_FILE_KEY_PREFIX.length)}`
    );
  }
  return labels;
}
