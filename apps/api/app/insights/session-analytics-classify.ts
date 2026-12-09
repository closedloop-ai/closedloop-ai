import {
  outcomeForEndsWithError,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import {
  BehavioralCause,
  LossClass,
} from "@repo/api/src/types/session-analytics";
import {
  normalizeSessionStatus,
  TERMINAL_SESSION_STATUSES,
} from "@repo/api/src/types/session-status";

export type OutcomeSignals = {
  endsWithError: boolean | null;
  producedArtifact: boolean;
  wallClockMinutes: number;
  status: string | null;
};

export type AnalyticsSessionSignals = OutcomeSignals & {
  hasFailureThrottle: boolean;
};

export const TERMINAL_ANALYTICS_SESSION_STATUSES: readonly string[] = [
  ...TERMINAL_SESSION_STATUSES,
];

export const FAILURE_THROTTLE_SOURCE_TYPES: readonly string[] = [
  SessionTraceThrottleSourceType.ProviderRateLimit,
  SessionTraceThrottleSourceType.UsageLimit,
  SessionTraceThrottleSourceType.ApiError,
];

export function outcomeOf(signals: OutcomeSignals): SpendOutcome {
  if (
    signals.status !== null &&
    signals.status !== undefined &&
    !TERMINAL_ANALYTICS_SESSION_STATUSES.includes(
      normalizeSessionStatus(signals.status)
    )
  ) {
    return SpendOutcome.Unknown;
  }
  return outcomeForEndsWithError(signals.endsWithError);
}

export function isLostSession(signals: OutcomeSignals): boolean {
  return (
    !signals.producedArtifact &&
    signals.wallClockMinutes > 0 &&
    outcomeOf(signals) !== SpendOutcome.Clean
  );
}

export function lossClassOf(
  signals: AnalyticsSessionSignals
): LossClass | null {
  if (!isLostSession(signals)) {
    return null;
  }
  if (outcomeOf(signals) === SpendOutcome.Unknown) {
    return LossClass.Unattributed;
  }
  return signals.hasFailureThrottle ? LossClass.Systemic : LossClass.Actionable;
}

export function behavioralCauseOf(
  signals: AnalyticsSessionSignals
): BehavioralCause | null {
  if (lossClassOf(signals) !== LossClass.Actionable) {
    return null;
  }
  return BehavioralCause.DeadEnded;
}

export function isRecoverableWasteBasis(signals: OutcomeSignals): boolean {
  return outcomeOf(signals) === SpendOutcome.Errored && isLostSession(signals);
}
