import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  DeadEndFlowPhase,
  type DeadEndFlowReason,
  DeadEndFlowRetryOutcome,
  type DeadEndFlowState,
  type DeadEndFlowTreatment,
  type DeadEndTelemetryCause,
  type DeadEndTelemetryPayload,
} from "../../shared/dead-end-telemetry-contract";
import {
  DesktopAppCoreMode,
  DesktopAppCoreModeContext,
} from "../shared-agent-sessions/desktop-app-core-mode";

export type DeadEndCause = {
  treatment: DeadEndFlowTreatment;
  state: DeadEndFlowState;
  reason: DeadEndFlowReason;
  retryOffered: boolean;
  httpStatus?: number;
};

export type DeadEndTelemetry = {
  trackRetry: (attempt: () => Promise<unknown>) => Promise<void>;
};

export type UseDeadEndTelemetryArgs = {
  cause: DeadEndCause | null;
  active?: boolean;
  report?: DeadEndReporter;
};

export type DeadEndReporter = (payload: DeadEndTelemetryPayload) => void;

type RetryInFlight = { attempt: number; cause: DeadEndCause };

export function useDeadEndTelemetry({
  cause,
  active = true,
  report = reportDeadEndEvent,
}: UseDeadEndTelemetryArgs): DeadEndTelemetry {
  const causeRef = useRef<DeadEndCause | null>(cause);
  causeRef.current = cause;
  const activeRef = useRef(active);
  activeRef.current = active;
  const reportRef = useRef(report);
  reportRef.current = report;
  const readsCloud =
    useContext(DesktopAppCoreModeContext) === DesktopAppCoreMode.Cloud;

  const emittedKeyRef = useRef<string | null>(null);
  const retryAttemptRef = useRef(0);
  const retryInFlightRef = useRef<RetryInFlight | null>(null);
  const retrySettledPendingRef = useRef<RetryInFlight | null>(null);
  const mountedRef = useRef(true);
  const [, setRetrySettleTick] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const currentCause = causeRef.current;
    const key = currentCause === null ? null : deadEndCauseKey(currentCause);

    const settled = retrySettledPendingRef.current;
    if (settled !== null) {
      retrySettledPendingRef.current = null;
      reportRef.current(
        buildSettledPayload(currentCause, settled.cause, settled.attempt)
      );
    }

    if (!activeRef.current) {
      return;
    }
    if (key === emittedKeyRef.current || retryInFlightRef.current !== null) {
      return;
    }
    emittedKeyRef.current = key;
    if (currentCause === null) {
      retryAttemptRef.current = 0;
      return;
    }
    reportRef.current({
      ...causePayloadFields(currentCause),
      phase: DeadEndFlowPhase.Rendered,
      retryAttempt: retryAttemptRef.current,
      ...(readsCloud ? { readsCloud: true } : {}),
    });
  });

  const trackRetry = useCallback(async (attempt: () => Promise<unknown>) => {
    const currentCause = causeRef.current;
    if (currentCause === null) {
      await attempt().catch(() => undefined);
      return;
    }
    if (retryInFlightRef.current !== null) {
      await attempt().catch(() => undefined);
      return;
    }
    retryAttemptRef.current += 1;
    const inFlight: RetryInFlight = {
      attempt: retryAttemptRef.current,
      cause: currentCause,
    };
    retryInFlightRef.current = inFlight;
    reportRef.current({
      ...causePayloadFields(currentCause),
      phase: DeadEndFlowPhase.RetryAttempted,
      retryAttempt: inFlight.attempt,
    });
    await attempt().catch(() => undefined);
    retryInFlightRef.current = null;
    if (!mountedRef.current) {
      return;
    }
    retrySettledPendingRef.current = inFlight;
    setRetrySettleTick((tick) => tick + 1);
  }, []);

  return { trackRetry };
}

export function deadEndCauseKey(cause: DeadEndCause): string {
  return [
    cause.treatment,
    cause.state,
    cause.reason,
    cause.httpStatus ?? "",
  ].join("|");
}

export function reportDeadEndEvent(payload: DeadEndTelemetryPayload): void {
  try {
    window.desktopApi.recordDeadEndTelemetry(payload).catch(() => undefined);
  } catch {}
}

function causePayloadFields(cause: DeadEndCause): DeadEndTelemetryCause {
  return {
    treatment: cause.treatment,
    state: cause.state,
    reason: cause.reason,
    retryOffered: cause.retryOffered,
    ...(cause.httpStatus === undefined ? {} : { httpStatus: cause.httpStatus }),
  };
}

function buildSettledPayload(
  liveCause: DeadEndCause | null,
  retriedCause: DeadEndCause,
  retryAttempt: number
): DeadEndTelemetryPayload {
  if (liveCause === null) {
    return {
      ...causePayloadFields(retriedCause),
      phase: DeadEndFlowPhase.RetrySettled,
      retryAttempt,
      retryOutcome: DeadEndFlowRetryOutcome.Recovered,
    };
  }
  return {
    ...causePayloadFields(liveCause),
    phase: DeadEndFlowPhase.RetrySettled,
    retryAttempt,
    retryOutcome: DeadEndFlowRetryOutcome.StillDeadEnd,
  };
}
