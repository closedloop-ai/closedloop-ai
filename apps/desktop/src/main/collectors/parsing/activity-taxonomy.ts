import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";

export const ACTIVE_PHASE_ORDER = [
  ACTIVITY_PHASE.Explore,
  ACTIVITY_PHASE.Plan,
  ACTIVITY_PHASE.Implement,
  ACTIVITY_PHASE.Validate,
] as const satisfies readonly ActivityPhase[];
