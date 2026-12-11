import { ACTIVITY_PHASE_LABEL } from "@repo/api/src/activity-phase-labels";
import { BranchVisibleLifecyclePhase } from "@repo/api/src/types/branch-phase-attribution";
import { labelize } from "@repo/api/src/utils/string";
import { UNATTRIBUTED_KEY } from "@repo/lib/branches/activity-rollup";
import { NON_WORK_PHASE_GREY } from "../non-work-phase-colors";

export type ActivityPhaseDisplay = {
  label: string;
  color: string;
};

const ACTIVITY_PHASE_DISPLAY: Record<string, ActivityPhaseDisplay> = {
  [BranchVisibleLifecyclePhase.Build]: {
    label: labelize(BranchVisibleLifecyclePhase.Build),
    color: "var(--chart-1)",
  },
  explore: { label: ACTIVITY_PHASE_LABEL.explore, color: "var(--chart-1)" },
  plan: { label: ACTIVITY_PHASE_LABEL.plan, color: "var(--chart-7)" },
  implement: { label: ACTIVITY_PHASE_LABEL.implement, color: "var(--chart-3)" },
  review: { label: ACTIVITY_PHASE_LABEL.review, color: "var(--chart-8)" },
  validate: { label: ACTIVITY_PHASE_LABEL.validate, color: "var(--chart-5)" },
  rework: { label: ACTIVITY_PHASE_LABEL.rework, color: "var(--destructive)" },
  other: {
    label: ACTIVITY_PHASE_LABEL.other,
    color: NON_WORK_PHASE_GREY.other,
  },
  idle: { label: ACTIVITY_PHASE_LABEL.idle, color: NON_WORK_PHASE_GREY.idle },
  [UNATTRIBUTED_KEY]: {
    label: ACTIVITY_PHASE_LABEL.unattributed,
    color: NON_WORK_PHASE_GREY.unattributed,
  },
};

const UNKNOWN_PHASE_COLOR = NON_WORK_PHASE_GREY.other;

function fallbackLabel(phase: string): string {
  return labelize(phase) || ACTIVITY_PHASE_LABEL.other;
}

export function getActivityPhaseDisplay(phase: string): ActivityPhaseDisplay {
  if (Object.hasOwn(ACTIVITY_PHASE_DISPLAY, phase)) {
    return ACTIVITY_PHASE_DISPLAY[phase]!;
  }
  return { label: fallbackLabel(phase), color: UNKNOWN_PHASE_COLOR };
}
