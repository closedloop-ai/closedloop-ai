import type { HarnessLaunchAttribution } from "@repo/lib/harness/launch-attribution";
import {
  buildHarnessLaunchAttribution,
  normalizeLaunchThreadSource,
} from "@repo/lib/harness/launch-attribution";
import { isSessionTerminatingLabel } from "@repo/lib/session-trace/derivation";
import { isHeadlessEntrypoint } from "@repo/lib/session-trace/headless";
import { isUnattendedAgentThread } from "@repo/lib/session-trace/thread-viewership";
import { sessionHasParsedTranscript } from "@repo/lib/session-trace/transcript";

type AutonomyTimelineRow = {
  eventType: string;
  createdAt: string;
  label: string;
  isForkReplayed?: boolean;
};

const HUMAN_EVENT_HINTS = ["user", "prompt"] as const;

export type SessionAutonomyInput = {
  promptTimestamps: string[];
  agentActivityTimestamps: string[];
  headless: boolean;
};

export function buildSessionAutonomyInput(input: {
  entrypoint: string | null;
  hasTranscript: boolean;
  launchAttribution?: HarnessLaunchAttribution;
  viewedByUser?: boolean;
  timelineRows: readonly AutonomyTimelineRow[];
  tokenEvents: readonly { created_at: string }[];
}): SessionAutonomyInput {
  const promptTimestamps: string[] = [];
  const agentActivityTimestamps: string[] = [];
  for (const row of input.timelineRows) {
    if (isPromptRow(row, input.hasTranscript)) {
      if (!isSessionTerminatingLabel(row.label)) {
        promptTimestamps.push(row.createdAt);
      }
      continue;
    }
    if (isHumanRow(row.eventType)) {
      continue;
    }
    agentActivityTimestamps.push(row.createdAt);
  }
  for (const tokenEvent of input.tokenEvents) {
    agentActivityTimestamps.push(tokenEvent.created_at);
  }
  return {
    promptTimestamps,
    agentActivityTimestamps,
    headless:
      isHeadlessEntrypoint(input.entrypoint) ||
      isUnattendedAgentThread(
        input.launchAttribution,
        input.viewedByUser ?? false
      ),
  };
}

export function buildSessionAutonomyInputFromTrace(
  metadata: Record<string, unknown> | null | undefined,
  timelineRows: readonly AutonomyTimelineRow[],
  tokenEvents: readonly { created_at: string }[],
  viewedByUser = false
): SessionAutonomyInput {
  const entrypoint = metadata?.entrypoint;
  return buildSessionAutonomyInput({
    entrypoint: typeof entrypoint === "string" ? entrypoint : null,
    hasTranscript: sessionHasParsedTranscript(metadata),
    launchAttribution: readLaunchAttributionForAutonomy(metadata),
    viewedByUser,
    timelineRows,
    tokenEvents,
  });
}

export function readLaunchAttributionForAutonomy(
  metadata: Record<string, unknown> | null | undefined
): HarnessLaunchAttribution | undefined {
  const facet = metadata?.harnessLaunchAttribution;
  if (typeof facet !== "object" || facet === null) {
    return;
  }
  const { promptSource, threadSource } = facet as Record<string, unknown>;
  return buildHarnessLaunchAttribution({
    threadSource: normalizeLaunchThreadSource(threadSource),
    ...(typeof promptSource === "string" ? { promptSource } : {}),
  });
}

export function isHumanRow(eventType: string): boolean {
  if (eventType === "UserMessage") {
    return true;
  }
  const normalized = eventType.toLowerCase();
  return HUMAN_EVENT_HINTS.some((hint) => normalized.includes(hint));
}

export function isPromptRow(
  row: AutonomyTimelineRow,
  hasTranscript: boolean
): boolean {
  if (hasTranscript) {
    return row.eventType === "UserMessage" && row.isForkReplayed !== true;
  }
  return isHumanRow(row.eventType);
}
