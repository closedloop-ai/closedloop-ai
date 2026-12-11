import {
  type AutonomyTier,
  classifyAutonomyTier,
} from "@repo/api/src/session-autonomy-tiers";
import { clamp01 } from "@repo/api/src/utils/math";

export const AutonomyLabel = {
  Unknown: "Unknown",
  Manual: "Manual",
  Mixed: "Mixed",
  Agentic: "Agentic",
} as const;
export type AutonomyLabel = (typeof AutonomyLabel)[keyof typeof AutonomyLabel];

const AUTONOMY_PROMPT_BURST_MS = 90 * 1000;
const AUTONOMY_IDLE_GAP_MS = 30 * 60 * 1000;

export const AUTONOMY_FORMULA_VERSION = 3;

export type AutonomyInput = {
  promptTimestamps: readonly string[];
  agentActivityTimestamps: readonly string[];
  headless?: boolean;
  sessionEnded?: boolean;
};

export type AutonomyAccumulator = {
  pushAgent(timeMs: number): void;
  pushPrompt(timeMs: number): void;
  finish(): { autonomy: number | null; steeringEpisodes: number | null };
};

export function createAutonomyAccumulator(input: {
  headless: boolean;
  sessionEnded: boolean;
}): AutonomyAccumulator {
  let agentEvidence = false;
  let promptEvidence = false;
  let previousPromptMs: number | null = null;
  let currentPromptMs: number | null = null;
  let previousAgentMs: number | null = null;
  let lastAgentMs: number | null = null;
  let latestEvidenceMs = Number.NEGATIVE_INFINITY;
  let episodeCount = 0;
  let agentWorkingMs = 0;
  let humanAttendingMs = 0;

  function closeWindow(windowEndMs: number): void {
    if (currentPromptMs === null) {
      return;
    }
    if (!input.headless) {
      humanAttendingMs += Math.min(
        Math.max(0, windowEndMs - (lastAgentMs ?? currentPromptMs)),
        AUTONOMY_IDLE_GAP_MS
      );
    }
  }

  return {
    pushAgent(timeMs) {
      if (!Number.isFinite(timeMs)) {
        return;
      }
      agentEvidence = true;
      latestEvidenceMs = Math.max(latestEvidenceMs, timeMs);
      if (currentPromptMs === null || timeMs <= currentPromptMs) {
        return;
      }
      agentWorkingMs += Math.min(
        timeMs - (previousAgentMs ?? currentPromptMs),
        AUTONOMY_IDLE_GAP_MS
      );
      previousAgentMs = timeMs;
      lastAgentMs = timeMs;
    },
    pushPrompt(timeMs) {
      if (!Number.isFinite(timeMs)) {
        return;
      }
      promptEvidence = true;
      latestEvidenceMs = Math.max(latestEvidenceMs, timeMs);
      closeWindow(timeMs);
      if (
        previousPromptMs === null ||
        timeMs - previousPromptMs > AUTONOMY_PROMPT_BURST_MS
      ) {
        episodeCount += 1;
      }
      previousPromptMs = timeMs;
      currentPromptMs = timeMs;
      previousAgentMs = null;
      lastAgentMs = null;
    },
    finish() {
      if (!(agentEvidence || promptEvidence)) {
        return { autonomy: null, steeringEpisodes: null };
      }
      if (!promptEvidence) {
        return input.headless
          ? { autonomy: 100, steeringEpisodes: 0 }
          : { autonomy: null, steeringEpisodes: null };
      }
      closeWindow(latestEvidenceMs);
      const steeringEpisodes = input.headless
        ? 0
        : Math.max(0, episodeCount - 1);
      const attributedMs = agentWorkingMs + humanAttendingMs;
      if (attributedMs <= 0) {
        if (input.headless) {
          return { autonomy: 100, steeringEpisodes: 0 };
        }
        return input.sessionEnded
          ? { autonomy: 0, steeringEpisodes }
          : { autonomy: null, steeringEpisodes };
      }
      return {
        autonomy: Math.round(clamp01(agentWorkingMs / attributedMs) * 100),
        steeringEpisodes,
      };
    },
  };
}

export function pushAutonomyEvidenceAtTimestamp(
  accumulator: AutonomyAccumulator,
  timeMs: number,
  evidence: { agent: boolean; prompt: boolean }
): void {
  if (evidence.agent) {
    accumulator.pushAgent(timeMs);
  }
  if (evidence.prompt) {
    accumulator.pushPrompt(timeMs);
  }
}

const AUTONOMY_LABEL_BY_TIER: Record<AutonomyTier, AutonomyLabel> = {
  unknown: AutonomyLabel.Unknown,
  guided: AutonomyLabel.Manual,
  mixed: AutonomyLabel.Mixed,
  high: AutonomyLabel.Agentic,
};

export function getAutonomyLabel(
  score: number | null | undefined
): AutonomyLabel {
  return AUTONOMY_LABEL_BY_TIER[classifyAutonomyTier(score)];
}

export function deriveAutonomyAndSteering(input: AutonomyInput): {
  autonomy: number | null;
  steeringEpisodes: number | null;
} {
  const promptTimes = sortedFiniteTimes(input.promptTimestamps);
  const agentTimes = sortedFiniteTimes(input.agentActivityTimestamps);
  const accumulator = createAutonomyAccumulator({
    headless: input.headless === true,
    sessionEnded: input.sessionEnded !== false,
  });
  let promptIndex = 0;
  let agentIndex = 0;
  while (promptIndex < promptTimes.length || agentIndex < agentTimes.length) {
    const prompt = promptTimes[promptIndex] ?? Number.POSITIVE_INFINITY;
    const agent = agentTimes[agentIndex] ?? Number.POSITIVE_INFINITY;
    const timeMs = Math.min(prompt, agent);
    let hasAgent = false;
    while (agentTimes[agentIndex] === timeMs) {
      hasAgent = true;
      agentIndex += 1;
    }
    let hasPrompt = false;
    while (promptTimes[promptIndex] === timeMs) {
      hasPrompt = true;
      promptIndex += 1;
    }
    pushAutonomyEvidenceAtTimestamp(accumulator, timeMs, {
      agent: hasAgent,
      prompt: hasPrompt,
    });
  }
  return accumulator.finish();
}

function sortedFiniteTimes(values: readonly string[]): number[] {
  return values
    .map((value) => Date.parse(value))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
}
