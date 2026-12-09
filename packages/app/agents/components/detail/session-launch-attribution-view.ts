import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  LaunchThreadSource,
  MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS,
  normalizeLaunchThreadSource,
} from "@repo/lib/harness/launch-attribution";
import { asRecord } from "@repo/lib/harness/type-guards";

export type SessionLaunchAttributionView = {
  threadSource: LaunchThreadSource | null;
  agentRole: string | null;
  agentNickname: string | null;
  depth: number | null;
  firstAttributedSkill: string | null;
  observedSkillCount: number | null;
  firstAttributedRecordIndex: number | null;
  observedRecordCount: number | null;
  promptSource: string | null;
};

export const SESSION_LAUNCH_ATTRIBUTION_SKILL_LABEL = "First attributed skill";

export const LAUNCH_THREAD_SOURCE_LABELS: Readonly<
  Record<LaunchThreadSource, string>
> = {
  [LaunchThreadSource.User]: "User-started",
  [LaunchThreadSource.Subagent]: "Agent-spawned",
  [LaunchThreadSource.Unknown]: "Unknown",
  [LaunchThreadSource.Unstated]: "Not stated",
};

export const LAUNCH_THREAD_SOURCE_UNKNOWN_EXPLANATION =
  "The harness stated how this thread began, in a word this build does not recognise. The word may name a launch mode added after it shipped; this build is behind.";

const PROMPT_SOURCE_LABELS: Readonly<Record<string, string>> = {
  typed: "Typed by a person",
  sdk: "Injected by the SDK",
  system: "Sent by the system",
  queued: "Queued",
};

export function formatPromptSource(promptSource: string): string {
  return PROMPT_SOURCE_LABELS[promptSource] ?? promptSource;
}

export function extractSessionLaunchAttribution(
  metadata: AgentSessionDetail["metadata"]
): SessionLaunchAttributionView | null {
  const facet = asRecord(asRecord(metadata)?.harnessLaunchAttribution);
  if (!facet) {
    return null;
  }
  const threadSource = statedThreadSource(facet.threadSource);
  const firstAttributedSkill = boundedString(facet.firstAttributedSkill);
  const position = firstAttributedSkill
    ? legiblePosition(
        facet.firstAttributedRecordIndex,
        facet.observedRecordCount
      )
    : NO_ATTRIBUTED_POSITION;
  const view: SessionLaunchAttributionView = {
    threadSource,
    agentRole: boundedString(facet.agentRole),
    agentNickname: boundedString(facet.agentNickname),
    depth: nonNegativeInteger(facet.depth),
    firstAttributedSkill,
    observedSkillCount: firstAttributedSkill
      ? positiveInteger(facet.observedSkillCount)
      : null,
    firstAttributedRecordIndex: position.firstAttributedRecordIndex,
    observedRecordCount: position.observedRecordCount,
    promptSource: boundedString(facet.promptSource),
  };
  return hasAnyStatedMember(view) ? view : null;
}

function hasAnyStatedMember(view: SessionLaunchAttributionView): boolean {
  return Object.values(view).some((value) => value !== null);
}

function statedThreadSource(value: unknown): LaunchThreadSource | null {
  const source = normalizeLaunchThreadSource(value);
  return source === LaunchThreadSource.Unstated ? null : source;
}

function boundedString(value: unknown): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS
    ? value
    : null;
}

export function formatAttributedSkill(
  attribution: SessionLaunchAttributionView
): {
  value: string;
  explanation: string;
} | null {
  const skill = attribution.firstAttributedSkill;
  if (skill === null) {
    return null;
  }
  const position =
    attribution.firstAttributedRecordIndex !== null &&
    attribution.observedRecordCount !== null
      ? ` (record ${attribution.firstAttributedRecordIndex} of ${attribution.observedRecordCount})`
      : "";
  const count =
    attribution.observedSkillCount === null
      ? ""
      : ` It is 1 of ${attribution.observedSkillCount} skill${attribution.observedSkillCount === 1 ? "" : "s"} attributed in this session.`;
  return {
    value: `${skill}${position}`,
    explanation: `${ATTRIBUTED_SKILL_CAVEAT}${count}`,
  };
}

const ATTRIBUTED_SKILL_CAVEAT =
  "The harness stamps this per turn and never marks a launch, so it names the earliest skill attributed in the transcript, not what started the session.";

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

const NO_ATTRIBUTED_POSITION: Pick<
  SessionLaunchAttributionView,
  "firstAttributedRecordIndex" | "observedRecordCount"
> = { firstAttributedRecordIndex: null, observedRecordCount: null };

function legiblePosition(
  rawIndex: unknown,
  rawCount: unknown
): Pick<
  SessionLaunchAttributionView,
  "firstAttributedRecordIndex" | "observedRecordCount"
> {
  const index = positiveInteger(rawIndex);
  const count = positiveInteger(rawCount);
  if (index === null || count === null || index > count) {
    return NO_ATTRIBUTED_POSITION;
  }
  return { firstAttributedRecordIndex: index, observedRecordCount: count };
}
