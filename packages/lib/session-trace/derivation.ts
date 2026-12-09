import {
  SessionPrLifecycleStatus as ContractSessionPrLifecycleStatus,
  type SessionPrLifecycleStatus as ContractSessionPrLifecycleStatusType,
  SessionTraceCorrectionSourceKind as ContractSessionTraceCorrectionKind,
  SessionTracePhaseSourceType as ContractSessionTracePhaseSourceType,
  SessionTraceThrottleSourceType as ContractSessionTraceThrottleSourceType,
  type PhaseIterations,
  type PhaseLoopback,
  type SessionMarker,
  type SessionPhase,
  type SessionPR,
  type SessionThrottle,
  type SessionTraceCorrectionSource,
  type SessionTracePhaseSource,
  type SessionTraceThrottleSource,
} from "@repo/api/src/types/agent-session";
import { PullRequestState } from "@repo/api/src/types/document";
import { clampPercent } from "@repo/api/src/utils/math";
import { deriveAutonomyAndSteering } from "./autonomy";

export const SessionTracePhaseSourceType = ContractSessionTracePhaseSourceType;
export const SessionTraceThrottleSourceType =
  ContractSessionTraceThrottleSourceType;
export const SessionTraceCorrectionKind = ContractSessionTraceCorrectionKind;
export const SessionPrLifecycleStatus = ContractSessionPrLifecycleStatus;
export type SessionPrLifecycleStatus = ContractSessionPrLifecycleStatusType;

export const SESSION_TRACE_SOURCE_LIMITS = {
  phaseSources: 100,
  throttleSources: 100,
  correctionSources: 100,
  markers: 500,
  markerLabel: 300,
  sourceText: 300,
  aggregatePayloadBytes: 64_000,
} as const;

export function clampMarkerLabel(label: string): string {
  return label.trim().slice(0, SESSION_TRACE_SOURCE_LIMITS.markerLabel);
}

export function resolveActivityEndMs(input: {
  endedAt: string | null | undefined;
  updatedAt: string | null | undefined;
  activityTimestamps: Iterable<string>;
}): number {
  let lastActivityMs = Number.NaN;
  for (const value of input.activityTimestamps) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && !(lastActivityMs >= ms)) {
      lastActivityMs = ms;
    }
  }
  const endedAtMs = input.endedAt ? Date.parse(input.endedAt) : Number.NaN;
  if (Number.isFinite(endedAtMs)) {
    return endedAtMs;
  }
  if (Number.isFinite(lastActivityMs)) {
    return lastActivityMs;
  }
  const updatedAtMs = input.updatedAt
    ? Date.parse(input.updatedAt)
    : Number.NaN;
  return Number.isFinite(updatedAtMs) ? updatedAtMs : Number.NaN;
}

const SESSION_TERMINATING_COMMANDS = /^\/(?:exit|quit)(?=\s|$)/i;

export function isSessionTerminatingLabel(label: string): boolean {
  return SESSION_TERMINATING_COMMANDS.test(label);
}

const TITLEIZE_SPLIT_PATTERN = /[-_\s]+/;

type TracePresentationInput = {
  startedAt: string;
  updatedAt: string;
  endedAt?: string | null;
  endMs?: number;
  promptTimestamps: readonly string[];
  agentActivityTimestamps: readonly string[];
  phaseSources?: readonly SessionTracePhaseSource[] | null;
  throttleSources?: readonly SessionTraceThrottleSource[] | null;
  correctionSources?: readonly SessionTraceCorrectionSource[] | null;
  headless?: boolean;
  autonomyResult?: {
    autonomy: number | null;
    steeringEpisodes: number | null;
  };
};

export function deriveSessionTracePresentation(input: TracePresentationInput): {
  autonomy: number | null;
  steeringEpisodes: number | null;
  phases: SessionPhase[];
  phaseIterations: PhaseIterations;
  phaseLoopbacks: PhaseLoopback[];
  throttles: SessionThrottle[];
  correctionMarkers: SessionMarker[];
} {
  const autonomy =
    input.autonomyResult ??
    deriveAutonomyAndSteering({
      promptTimestamps: input.promptTimestamps,
      agentActivityTimestamps: input.agentActivityTimestamps,
      headless: input.headless,
      sessionEnded: input.endedAt != null,
    });
  const phases = derivePhases(input.phaseSources ?? []);
  return {
    ...autonomy,
    phases: phases.phases,
    phaseIterations: phases.phaseIterations,
    phaseLoopbacks: phases.phaseLoopbacks,
    throttles: deriveThrottles(input),
    correctionMarkers: deriveCorrectionMarkers(input),
  };
}

export function derivePrLifecycleStatus(input: {
  prState?: string | null;
  closedAt?: string | Date | null;
  mergedAt?: string | Date | null;
}): SessionPrLifecycleStatus {
  if (input.mergedAt || input.prState === PullRequestState.Merged) {
    return SessionPrLifecycleStatus.Merged;
  }
  if (input.closedAt || input.prState === PullRequestState.Closed) {
    return SessionPrLifecycleStatus.Closed;
  }
  if (input.prState === PullRequestState.Open) {
    return SessionPrLifecycleStatus.Open;
  }
  return SessionPrLifecycleStatus.Unknown;
}

export function sessionPrWithLifecycle(input: {
  num: number | string;
  title?: string | null;
  status?: string | null;
  prState?: string | null;
  closedAt?: string | Date | null;
  mergedAt?: string | Date | null;
}): SessionPR {
  return {
    num: input.num,
    title: input.title?.trim() || `PR #${input.num}`,
    status:
      input.status ??
      derivePrLifecycleStatus({
        prState: input.prState,
        closedAt: input.closedAt,
        mergedAt: input.mergedAt,
      }),
  };
}

function derivePhases(sources: readonly SessionTracePhaseSource[]): {
  phases: SessionPhase[];
  phaseIterations: PhaseIterations;
  phaseLoopbacks: PhaseLoopback[];
} {
  const byKey = new Map<string, SessionPhase>();
  const durationMsByKey = new Map<string, number>();
  const phaseIterations: PhaseIterations = {};
  const phaseLoopbacks: PhaseLoopback[] = [];
  const sorted = [...sources].sort(
    (left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt)
  );
  let previousKey: string | null = null;
  for (const source of sorted) {
    const key = source.phaseKey.trim();
    if (!key) {
      continue;
    }
    phaseIterations[key] = (phaseIterations[key] ?? 0) + 1;
    const existing = byKey.get(key);
    const durationMs = durationBetween(source.startedAt, source.endedAt);
    const cumulativeDurationMs = (durationMsByKey.get(key) ?? 0) + durationMs;
    durationMsByKey.set(key, cumulativeDurationMs);
    byKey.set(key, {
      key,
      label: source.label?.trim() || titleize(key),
      dur: formatDuration(cumulativeDurationMs),
      cost: "$0.00",
      cOut: existing?.cOut ?? 0,
      cCache: existing?.cCache ?? 0,
      cIn: existing?.cIn ?? 0,
    });
    if (previousKey && previousKey !== key && phaseIterations[key]! > 1) {
      phaseLoopbacks.push({
        from: previousKey,
        to: key,
        label: `${titleize(previousKey)} -> ${titleize(key)}`,
        depth: phaseIterations[key]!,
      });
    }
    previousKey = key;
  }
  return { phases: [...byKey.values()], phaseIterations, phaseLoopbacks };
}

function resolvePresentationEndMs(input: TracePresentationInput): number {
  if (input.endMs !== undefined && Number.isFinite(input.endMs)) {
    return input.endMs;
  }
  return Date.parse(input.endedAt ?? input.updatedAt);
}

function deriveThrottles(input: TracePresentationInput): SessionThrottle[] {
  const startMs = Date.parse(input.startedAt);
  const endMs = resolvePresentationEndMs(input);
  const durationMs = Number.isFinite(endMs - startMs) ? endMs - startMs : 1;
  return (input.throttleSources ?? []).flatMap((source, index) => {
    const observedMs = Date.parse(source.observedAt);
    if (!Number.isFinite(observedMs)) {
      return [];
    }
    const retryMs = source.retryAfterSeconds
      ? observedMs + source.retryAfterSeconds * 1000
      : Date.parse(source.resetAt ?? source.observedAt);
    const throttleEndMs = Number.isFinite(retryMs) ? retryMs : observedMs;
    return [
      {
        x0: clampPercent(((observedMs - startMs) / durationMs) * 100),
        t0: source.observedAt,
        t1: new Date(Math.max(throttleEndMs, observedMs)).toISOString(),
        durMin: Math.max(0, (throttleEndMs - observedMs) / 60_000),
        tl: index,
      },
    ];
  });
}

function deriveCorrectionMarkers(
  input: TracePresentationInput
): SessionMarker[] {
  const startMs = Date.parse(input.startedAt);
  const endMs = resolvePresentationEndMs(input);
  const durationMs = Number.isFinite(endMs - startMs) ? endMs - startMs : 1;
  return (input.correctionSources ?? []).flatMap((source, index) => {
    const observedMs = Date.parse(source.observedAt);
    if (!Number.isFinite(observedMs)) {
      return [];
    }
    return [
      {
        kind: "frust",
        x: clampPercent(((observedMs - startMs) / durationMs) * 100),
        t: source.observedAt,
        label: clampMarkerLabel(source.label?.trim() || titleize(source.kind)),
        tl: index,
      },
    ];
  });
}

function durationBetween(
  start: string,
  end: string | null | undefined
): number {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end ?? start);
  return Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(0, endMs - startMs)
    : 0;
}

function formatDuration(durationMs: number): string {
  const minutes = Math.round(durationMs / 60_000);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours}h ${remainder}m` : `${hours}h`;
}

function titleize(value: string): string {
  return value
    .split(TITLEIZE_SPLIT_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}
