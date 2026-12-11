import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";

export type SkillShadowCommandOccurrence = {
  bareName: string;
  invokedAt: string | null;
  resolved: boolean;
};

export type SkillShadowSkillOccurrence = {
  bareName: string;
  invokedAt: string | null;
  subagent: boolean;
};

type ClaimableCommand = {
  index: number;
  invokedAt: string | null;
};

export function skillShadowedCommandIndexes(
  commands: readonly SkillShadowCommandOccurrence[],
  skills: readonly SkillShadowSkillOccurrence[]
): ReadonlySet<number> {
  const shadowed = new Set<number>();
  const claimableByName = groupClaimableCommands(commands);
  if (claimableByName.size === 0) {
    return shadowed;
  }
  for (const [bareName, claimable] of claimableByName) {
    claimCommands(claimable, skillOccurrencesFor(skills, bareName), shadowed);
  }
  return shadowed;
}

export function skillShadowSkillOccurrences(
  candidates: readonly AgentComponentInvocationCandidate[]
): SkillShadowSkillOccurrence[] {
  const occurrences: SkillShadowSkillOccurrence[] = [];
  const seenInvocationIds = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.componentKind !== AgentComponentInvocationKind.Skill) {
      continue;
    }
    if (seenInvocationIds.has(candidate.externalInvocationId)) {
      continue;
    }
    seenInvocationIds.add(candidate.externalInvocationId);
    occurrences.push({
      bareName: candidate.componentKey,
      invokedAt: candidate.invokedAt,
      subagent: candidate.parentAgentId !== null,
    });
  }
  return occurrences;
}

export function bareComponentName(componentKey: string): string {
  return componentKey.startsWith("/") ? componentKey.slice(1) : componentKey;
}

function compareInvokedAt(left: string | null, right: string | null): number {
  if (left === right) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  return left < right ? -1 : 1;
}

function groupClaimableCommands(
  commands: readonly SkillShadowCommandOccurrence[]
): Map<string, ClaimableCommand[]> {
  const grouped = new Map<string, ClaimableCommand[]>();
  for (const [index, command] of commands.entries()) {
    if (command.resolved) {
      continue;
    }
    const entry: ClaimableCommand = { index, invokedAt: command.invokedAt };
    const bucket = grouped.get(command.bareName);
    if (bucket) {
      bucket.push(entry);
    } else {
      grouped.set(command.bareName, [entry]);
    }
  }
  for (const bucket of grouped.values()) {
    bucket.sort((left, right) =>
      compareInvokedAt(left.invokedAt, right.invokedAt)
    );
  }
  return grouped;
}

function skillOccurrencesFor(
  skills: readonly SkillShadowSkillOccurrence[],
  bareName: string
): SkillShadowSkillOccurrence[] {
  const matching: SkillShadowSkillOccurrence[] = [];
  for (const skill of skills) {
    if (skill.bareName === bareName && !skill.subagent) {
      matching.push(skill);
    }
  }
  matching.sort((left, right) =>
    compareInvokedAt(left.invokedAt, right.invokedAt)
  );
  return matching;
}

function claimCommands(
  claimable: readonly ClaimableCommand[],
  skills: readonly SkillShadowSkillOccurrence[],
  shadowed: Set<number>
): void {
  const claimed = new Set<number>();
  for (const skill of skills) {
    const position = claimPosition(claimable, claimed, skill.invokedAt);
    if (position === null) {
      continue;
    }
    claimed.add(position);
    const command = claimable[position];
    if (command) {
      shadowed.add(command.index);
    }
  }
}

function claimPosition(
  claimable: readonly ClaimableCommand[],
  claimed: ReadonlySet<number>,
  skillTimestamp: string | null
): number | null {
  let preceding: number | null = null;
  let earliestUnclaimed: number | null = null;
  let earliestUnpositioned: number | null = null;
  for (const [position, command] of claimable.entries()) {
    if (claimed.has(position)) {
      continue;
    }
    if (earliestUnclaimed === null) {
      earliestUnclaimed = position;
    }
    if (earliestUnpositioned === null && command.invokedAt === null) {
      earliestUnpositioned = position;
    }
    if (precedes(command.invokedAt, skillTimestamp)) {
      preceding = position;
    }
  }
  if (preceding !== null) {
    return preceding;
  }
  return skillTimestamp === null ? earliestUnclaimed : earliestUnpositioned;
}

function precedes(
  commandTimestamp: string | null,
  skillTimestamp: string | null
): boolean {
  if (commandTimestamp === null || skillTimestamp === null) {
    return false;
  }
  return commandTimestamp <= skillTimestamp;
}
