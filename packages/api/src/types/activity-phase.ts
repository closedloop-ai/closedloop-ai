export const ACTIVITY_PHASE = {
  Explore: "explore",
  Plan: "plan",
  Implement: "implement",
  Review: "review",
  Validate: "validate",
  Rework: "rework",
  Other: "other",
  Idle: "idle",
} as const;

export type ActivityPhase =
  (typeof ACTIVITY_PHASE)[keyof typeof ACTIVITY_PHASE];
