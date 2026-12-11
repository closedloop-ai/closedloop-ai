export type AutonomyTier = "high" | "mixed" | "guided" | "unknown";

export const AUTONOMY_TIER_MIN_SCORE = {
  high: 70,
  mixed: 35,
  guided: 0,
} as const;

export function classifyAutonomyTier(
  value: number | null | undefined
): AutonomyTier {
  if (value == null) {
    return "unknown";
  }
  if (value >= AUTONOMY_TIER_MIN_SCORE.high) {
    return "high";
  }
  if (value >= AUTONOMY_TIER_MIN_SCORE.mixed) {
    return "mixed";
  }
  return "guided";
}

export function matchesAutonomyTier(
  value: number | null | undefined,
  tier: string
): boolean {
  return classifyAutonomyTier(value) === tier;
}

export type AutonomyTierRange = { gte?: number; lt?: number; isNull?: boolean };

export function autonomyTierRange(tier: string): AutonomyTierRange | null {
  switch (tier) {
    case "high":
      return { gte: AUTONOMY_TIER_MIN_SCORE.high };
    case "mixed":
      return {
        gte: AUTONOMY_TIER_MIN_SCORE.mixed,
        lt: AUTONOMY_TIER_MIN_SCORE.high,
      };
    case "guided":
      return {
        gte: AUTONOMY_TIER_MIN_SCORE.guided,
        lt: AUTONOMY_TIER_MIN_SCORE.mixed,
      };
    case "unknown":
      return { isNull: true };
    default:
      return null;
  }
}

export type SessionAutonomyTierFilterOption = {
  value: AutonomyTier;
  label: string;
};

export const SESSION_AUTONOMY_TIER_FILTER_OPTIONS: readonly SessionAutonomyTierFilterOption[] =
  [
    { value: "high", label: "High" },
    { value: "mixed", label: "Mixed" },
    { value: "guided", label: "Guided" },
    { value: "unknown", label: "Unknown" },
  ];
