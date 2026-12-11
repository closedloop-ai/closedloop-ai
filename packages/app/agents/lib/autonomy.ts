import {
  type AutonomyTier,
  classifyAutonomyTier,
} from "@repo/api/src/session-autonomy-tiers";

export type { AutonomyTier } from "@repo/api/src/session-autonomy-tiers";

export function getAutonomyTier(
  value: number | null | undefined
): AutonomyTier {
  return classifyAutonomyTier(value);
}

const AUTONOMY_TIER_WORD: Record<AutonomyTier, string> = {
  high: "High",
  mixed: "Mixed",
  guided: "Guided",
  unknown: "Unknown",
};

export function getAutonomyLabel(value: number | null | undefined): string {
  return `${AUTONOMY_TIER_WORD[getAutonomyTier(value)]} autonomy`;
}

export function getAutonomyShortLabel(
  value: number | null | undefined
): string {
  return AUTONOMY_TIER_WORD[getAutonomyTier(value)];
}
