import {
  deriveTurnTimestamps,
  isForkReplayedMessage,
  MAX_METADATA_HUMAN_TURN_TIMESTAMPS,
} from "./human-turn-timestamps";

export const AGENT_TURN_TIMESTAMPS_METADATA_KEY = "agentTurnTimestamps";

export const MAX_METADATA_AGENT_TURN_TIMESTAMPS =
  MAX_METADATA_HUMAN_TURN_TIMESTAMPS;

export function collectLegacyAgentTurnUnits(
  messages: unknown,
  headless: boolean
): string[] {
  if (!Array.isArray(messages)) {
    return [];
  }
  const units: string[] = [];
  for (const el of messages) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      continue;
    }
    const { role, timestamp } = el as { role?: unknown; timestamp?: unknown };
    const isAgentRole = role === "assistant" || (role === "human" && headless);
    if (!isAgentRole) {
      continue;
    }
    if (isForkReplayedMessage(el)) {
      continue;
    }
    if (typeof timestamp !== "string") {
      continue;
    }
    units.push(timestamp);
  }
  return units;
}

export function deriveAgentTurnTimestamps(metadata: unknown): string[] | null {
  return deriveTurnTimestamps(
    metadata,
    collectLegacyAgentTurnUnits,
    MAX_METADATA_AGENT_TURN_TIMESTAMPS
  );
}
