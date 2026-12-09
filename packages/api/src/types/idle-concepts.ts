import { ACTIVITY_PHASE_LABEL } from "../activity-phase-labels";

export const IdleConcept = {
  PhantomSession: "phantom_session",
  ActivityGap: "activity_gap",
  StalledRun: "stalled_run",
  TraceGap: "trace_gap",
} as const;

export type IdleConcept = (typeof IdleConcept)[keyof typeof IdleConcept];

export function isSessionLevelIdleConcept(concept: IdleConcept): boolean {
  return concept === IdleConcept.PhantomSession;
}

export type IdleConceptDescriptor = {
  concept: IdleConcept;
  label: string;
  condition: string;
  rationale: string;
  ssot: string;
  isSession: boolean;
};

export const IDLE_CONCEPTS: Readonly<
  Record<IdleConcept, IdleConceptDescriptor>
> = {
  [IdleConcept.PhantomSession]: {
    concept: IdleConcept.PhantomSession,
    label: "Idle session",
    condition:
      "A persisted sessionDetail row that is NOT substantive: 0 turns AND 0 tokens (input + output + cache read + cache write) AND 0 tool uses AND 0 component invocations (ISS-5801); nulls coalesce to 0.",
    rationale:
      "The desktop live-hook INSERTs a 0-turn/0-token row on SessionStart before any real activity. This is the only session-level idle concept and the only thing counted as a session (the idleCount reveal, the quality filter).",
    ssot: "@repo/api/src/agent-session-filters (isSubstantiveSession); SQL twin SESSION_SUBSTANTIVE_WHERE/SESSION_IDLE_WHERE; desktop sync twin synced-session-substantive.ts",
    isSession: true,
  },
  [IdleConcept.ActivityGap]: {
    concept: IdleConcept.ActivityGap,
    label: ACTIVITY_PHASE_LABEL.idle,
    condition:
      "An inter-turn span of at least ACTIVITY_IDLE_GAP_MS that the versioned activity classifier opens as a first-class `idle` segment (evidence-free active spans are `other`, not idle).",
    rationale:
      "A timeline phase within a single session, classified and persisted as classifier-versioned rows (a threshold/rule change is a version bump + backfill, not a live re-derive), then aggregated for display. Not a session, not counted; needs no reclassification.",
    ssot: "classifyActivitySegments (apps/desktop collectors/parsing/activity-segment-classifier.ts — ACTIVITY_IDLE_GAP_MS + ACTIVITY_CLASSIFIER_VERSION); read-time aggregation via @repo/lib/sessions/activity-segment-aggregation (IDLE_PHASE_KEY)",
    isSession: false,
  },
  [IdleConcept.StalledRun]: {
    concept: IdleConcept.StalledRun,
    label: "Stalled",
    condition:
      "A currently-running session whose latest genuine activity (lastActivityAt) is older than ACTIVE_RUN_STALL_TIMEOUT_MS and is not awaiting user input.",
    rationale:
      "A derived in-memory Active-runs phase computed 1:1 from a running session's list row on every render. Never a new record; needs no reclassification.",
    ssot: "@repo/app/agents/lib/active-runs (ACTIVE_RUN_PHASE_KIND.Stalled)",
    isSession: false,
  },
  [IdleConcept.TraceGap]: {
    concept: IdleConcept.TraceGap,
    label: "Idle gap",
    condition:
      "An idle MergedTraceItem synthesized at render time to visualize a pause in the cross-session merged trace, wherever the interval from the end of the last still-running item to the next item's start reaches the idle threshold.",
    rationale:
      "A presentational trace element synthesized for the merged trace; never persisted, never a session, not counted; needs no reclassification. (ISS-8652: buildTraceGroups renders the adapted `{ type: 'idle'; gap }` TurnItem as its own row behind the session-trace-idle-rows gate, so that variant is the rendered gap once the gate is open.)",
    ssot: "@repo/lib/branches/merged-trace (buildMergedTrace — synthesized `idle` MergedTraceItem)",
    isSession: false,
  },
};

export function idleConceptLabel(concept: IdleConcept): string {
  return IDLE_CONCEPTS[concept].label;
}
