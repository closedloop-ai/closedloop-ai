import {
  ACTIVE_RUNS_FEATURE_FLAG_KEY as ACTIVE_RUNS_FEATURE_FLAG_KEY_CANONICAL,
  type AgentSessionListItem,
} from "@repo/api/src/types/agent-session";
import { UNTITLED_SESSION_LABEL } from "@repo/collaboration/shared/notification-labels";

export const ACTIVE_RUNS_FEATURE_FLAG_KEY =
  ACTIVE_RUNS_FEATURE_FLAG_KEY_CANONICAL;

export const ACTIVE_RUN_STALL_TIMEOUT_MS = 5 * 60 * 1000;

export const ACTIVE_RUN_PHASE_KIND = {
  AwaitingInput: "awaiting",
  Stalled: "stalled",
  Working: "working",
} as const;
export type ActiveRunPhaseKind =
  (typeof ACTIVE_RUN_PHASE_KIND)[keyof typeof ACTIVE_RUN_PHASE_KIND];

export type ActiveRunView = {
  id: string;
  name: string;
  harness: string;
  phaseKind: ActiveRunPhaseKind;
  phaseLabel: string;
  isStalled: boolean;
  awaitingInput: boolean;
  tokenBurn: number;
  startedAt: Date;
  lastActivityAt: Date;
  inactiveForMs: number;
};

const FALLBACK_WORKING_LABEL = "Working";

function toMs(value: Date): number {
  const ms =
    value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function activeRunTokenBurn(item: AgentSessionListItem): number {
  return (
    item.inputTokens +
    item.outputTokens +
    item.cacheReadTokens +
    item.cacheWriteTokens
  );
}

function currentPhaseLabel(item: AgentSessionListItem): string {
  const phases = item.phases;
  if (!phases || phases.length === 0) {
    return FALLBACK_WORKING_LABEL;
  }
  const last = phases.at(-1)?.label?.trim();
  return last ? last : FALLBACK_WORKING_LABEL;
}

export function deriveActiveRun(
  item: AgentSessionListItem,
  nowMs: number
): ActiveRunView {
  const lastActivityMs = toMs(item.lastActivityAt);
  const inactiveForMs = Math.max(0, nowMs - lastActivityMs);
  const awaitingInput = item.awaitingInputSince != null;
  const isStalled =
    !awaitingInput && inactiveForMs >= ACTIVE_RUN_STALL_TIMEOUT_MS;

  let phaseKind: ActiveRunPhaseKind = ACTIVE_RUN_PHASE_KIND.Working;
  let phaseLabel = currentPhaseLabel(item);
  if (awaitingInput) {
    phaseKind = ACTIVE_RUN_PHASE_KIND.AwaitingInput;
    phaseLabel = "Awaiting input";
  } else if (isStalled) {
    phaseKind = ACTIVE_RUN_PHASE_KIND.Stalled;
    phaseLabel = "Stalled";
  }

  return {
    id: item.id,
    name: item.name?.trim() ? item.name : UNTITLED_SESSION_LABEL,
    harness: item.harness,
    phaseKind,
    phaseLabel,
    isStalled,
    awaitingInput,
    tokenBurn: activeRunTokenBurn(item),
    startedAt: item.startedAt,
    lastActivityAt: item.lastActivityAt,
    inactiveForMs,
  };
}

export function deriveActiveRuns(
  items: AgentSessionListItem[],
  nowMs: number
): ActiveRunView[] {
  const order: Record<ActiveRunPhaseKind, number> = {
    [ACTIVE_RUN_PHASE_KIND.Stalled]: 0,
    [ACTIVE_RUN_PHASE_KIND.AwaitingInput]: 1,
    [ACTIVE_RUN_PHASE_KIND.Working]: 2,
  };
  return items
    .map((item) => deriveActiveRun(item, nowMs))
    .sort((a, b) => {
      const byKind = order[a.phaseKind] - order[b.phaseKind];
      if (byKind !== 0) {
        return byKind;
      }
      return toMs(b.lastActivityAt) - toMs(a.lastActivityAt);
    });
}
