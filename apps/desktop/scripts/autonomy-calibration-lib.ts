import { clampPercent, median } from "@repo/api/src/utils/math";
import { deriveAutonomyAndSteering } from "@repo/lib/session-trace/autonomy";
import type { ScoredSession } from "./autonomy-calibration-report.js";

export const ANCESTOR_PROMPT_BURST_MS = 90 * 1000;
export const ANCESTOR_LONG_STRETCH_MS = 5 * 60 * 1000;
export const ANCESTOR_AGENTIC_MEDIAN_MS = 15 * 60 * 1000;
export const ANCESTOR_LIGHT_STEERING_PER_HOUR = 2;
export const ANCESTOR_HEAVY_STEERING_PER_HOUR = 20;
const MS_PER_HOUR = 3_600_000;

export type SessionInput = {
  id: string;
  harness: string | null;
  headless: boolean;
  promptTimestamps: string[];
  agentActivityTimestamps: string[];
  activityTimestamps: string[];
};

export function scoreSession(input: SessionInput): ScoredSession {
  const derived = deriveAutonomyAndSteering({
    promptTimestamps: input.promptTimestamps,
    agentActivityTimestamps: input.agentActivityTimestamps,
    headless: input.headless,
  });
  const all = sortedTimes([
    ...input.promptTimestamps,
    ...input.agentActivityTimestamps,
  ]);
  const wallMs = all.length > 1 ? (all.at(-1) ?? 0) - (all[0] ?? 0) : 0;
  return {
    id: input.id,
    harness: input.harness,
    headless: input.headless,
    prompts: input.promptTimestamps.length,
    autonomy: derived.autonomy,
    steeringEpisodes: derived.steeringEpisodes,
    ancestor: ancestorAutonomy(
      input.promptTimestamps,
      input.activityTimestamps
    ),
    wallMinutes: wallMs / 60_000,
  };
}

export function ancestorAutonomy(
  promptTimestamps: readonly string[],
  activityTimestamps: readonly string[]
): number | null {
  const prompts = sortedTimes(promptTimestamps);
  const activity = sortedTimes(activityTimestamps);
  if (prompts.length === 0 || activity.length === 0) {
    return null;
  }
  const lastMs = activity.at(-1) ?? 0;
  const spanMs = Math.max(0, lastMs - (activity[0] ?? 0));
  const episodes = groupBursts(prompts, ANCESTOR_PROMPT_BURST_MS);
  const stretches = episodes
    .map((episode, index) =>
      Math.max(0, (episodes[index + 1]?.start ?? lastMs) - episode.end)
    )
    .filter((value) => value > 0);
  const stretchTotal = stretches.reduce((sum, value) => sum + value, 0);
  const longTotal = stretches
    .filter((value) => value >= ANCESTOR_LONG_STRETCH_MS)
    .reduce((sum, value) => sum + value, 0);
  const parts: { value: number; weight: number }[] = [
    {
      value: clampPercent((longTotal / (stretchTotal || 1)) * 100),
      weight: 0.35,
    },
  ];
  const medianStretch = median(stretches);
  if (medianStretch !== null) {
    parts.push({
      value: clampPercent((medianStretch / ANCESTOR_AGENTIC_MEDIAN_MS) * 100),
      weight: 0.45,
    });
  }
  if (spanMs > 0) {
    const perHour = Math.max(0, episodes.length - 1) / (spanMs / MS_PER_HOUR);
    parts.push({
      value:
        100 -
        clampPercent(
          ((perHour - ANCESTOR_LIGHT_STEERING_PER_HOUR) /
            (ANCESTOR_HEAVY_STEERING_PER_HOUR -
              ANCESTOR_LIGHT_STEERING_PER_HOUR)) *
            100
        ),
      weight: 0.2,
    });
  }
  const weightTotal = parts.reduce((sum, part) => sum + part.weight, 0);
  if (weightTotal === 0) {
    return null;
  }
  return Math.round(
    parts.reduce((sum, part) => sum + part.value * part.weight, 0) / weightTotal
  );
}

export function sortedTimes(values: readonly string[]): number[] {
  return values
    .map((value) => Date.parse(value))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
}

export function groupBursts(
  times: readonly number[],
  burstMs: number
): { start: number; end: number }[] {
  const episodes: { start: number; end: number }[] = [];
  for (const time of times) {
    const current = episodes.at(-1);
    if (current && time - current.end <= burstMs) {
      current.end = time;
      continue;
    }
    episodes.push({ start: time, end: time });
  }
  return episodes;
}

export function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}
