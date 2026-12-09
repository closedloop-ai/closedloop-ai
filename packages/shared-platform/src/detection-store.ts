"use client";

import { useEffect, useSyncExternalStore } from "react";
import { probeGateway } from "./gateway-probe";
import type { GatewayDetectionState } from "./types";

const CACHE_TTL_MS = 60_000;
const DETECTED_POLL_INTERVAL_MS = 10_000;
const DEFAULT_MAX_ABSENT_SWEEPS = 1;
const FAST_POLL_MAX_ABSENT_SWEEPS = 12;
const RECOVERY_MAX_ABSENT_SWEEPS = 3;
const REARM_BASE_INTERVAL_MS = 30_000;
const REARM_MAX_INTERVAL_MS = 30 * 60_000;
const REARM_MAX_ATTEMPTS = 8;

const DEFAULT_STATE: GatewayDetectionState = {
  detected: false,
  loading: true,
  port: null,
  version: null,
  machineName: null,
  gatewayId: null,
  capabilities: null,
  onboardingCompleted: null,
  checkedAt: null,
};

let snapshot: GatewayDetectionState = DEFAULT_STATE;
let expiresAt = 0;
let inFlight: Promise<GatewayDetectionState> | null = null;
let absentSweeps = 0;
let fastPollLoops = 0;
let rearmAttempts = 0;
let sawGateway = false;

const listeners = new Set<() => void>();
const resumeHandlers = new Set<(result: GatewayDetectionState) => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getGatewayDetectionSnapshot(): GatewayDetectionState {
  return snapshot;
}

export function subscribeGatewayDetection(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function recordProbeOutcome(detected: boolean): void {
  if (detected) {
    absentSweeps = 0;
    rearmAttempts = 0;
    sawGateway = true;
    return;
  }
  absentSweeps = Math.min(absentSweeps + 1, FAST_POLL_MAX_ABSENT_SWEEPS + 1);
  if (sawGateway && absentSweeps >= RECOVERY_MAX_ABSENT_SWEEPS) {
    sawGateway = false;
  }
}

export function ensureGatewayDetection(options?: {
  force?: boolean;
}): Promise<GatewayDetectionState> {
  if (globalThis.window === undefined) {
    return Promise.resolve({
      ...DEFAULT_STATE,
      loading: false,
    });
  }

  const now = Date.now();
  if (!options?.force) {
    if (snapshot.checkedAt && now < expiresAt) {
      return Promise.resolve(snapshot);
    }
    if (absentSweeps > 0) {
      return Promise.resolve(snapshot);
    }
  }
  if (inFlight) {
    return inFlight;
  }

  if (!snapshot.checkedAt) {
    snapshot = { ...snapshot, loading: true };
    emitChange();
  }

  inFlight = probeGateway()
    .then((result) => {
      const checkedAt = Date.now();
      snapshot = {
        ...result,
        loading: false,
        checkedAt,
      };
      expiresAt = checkedAt + CACHE_TTL_MS;
      recordProbeOutcome(result.detected);
      emitChange();
      return snapshot;
    })
    .catch(() => {
      const checkedAt = Date.now();
      snapshot = {
        detected: false,
        loading: false,
        port: null,
        version: null,
        machineName: null,
        gatewayId: null,
        capabilities: null,
        onboardingCompleted: null,
        checkedAt,
      };
      expiresAt = checkedAt + CACHE_TTL_MS;
      recordProbeOutcome(false);
      emitChange();
      return snapshot;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

const DISABLED_STATE: GatewayDetectionState = {
  detected: false,
  loading: false,
  port: null,
  version: null,
  machineName: null,
  gatewayId: null,
  capabilities: null,
  onboardingCompleted: null,
  checkedAt: null,
};

export function getAbsentSweepCount(): number {
  return absentSweeps;
}

export function getNextProbeDelayMs(
  result: GatewayDetectionState,
  options?: { fastPoll?: boolean; absentSweeps?: number; recovering?: boolean }
): number | null {
  if (result.detected) {
    return DETECTED_POLL_INTERVAL_MS;
  }
  const sweeps = options?.absentSweeps ?? 0;
  if (sweeps < resolveAbsentBudget(options)) {
    return DETECTED_POLL_INTERVAL_MS;
  }
  return null;
}

function resolveAbsentBudget(options?: {
  fastPoll?: boolean;
  recovering?: boolean;
}): number {
  if (options?.fastPoll) {
    return FAST_POLL_MAX_ABSENT_SWEEPS;
  }
  if (options?.recovering) {
    return RECOVERY_MAX_ABSENT_SWEEPS;
  }
  return DEFAULT_MAX_ABSENT_SWEEPS;
}

export function isRecoveringGatewayDetection(): boolean {
  return sawGateway;
}

export function getRearmIntervalMs(): number {
  return Math.min(
    REARM_BASE_INTERVAL_MS * 2 ** rearmAttempts,
    REARM_MAX_INTERVAL_MS
  );
}

export function canRearmGatewayDetection(): boolean {
  if (snapshot.checkedAt === null) {
    return true;
  }
  return Date.now() - snapshot.checkedAt >= getRearmIntervalMs();
}

export function rearmGatewayDetection(options?: {
  userInitiated?: boolean;
}): Promise<GatewayDetectionState> {
  if (inFlight === null && !options?.userInitiated) {
    rearmAttempts = Math.min(rearmAttempts + 1, REARM_MAX_ATTEMPTS);
  }
  absentSweeps = 0;
  expiresAt = 0;

  const probe = ensureGatewayDetection({ force: true });
  probe
    .then((result) => {
      for (const resume of resumeHandlers) {
        resume(result);
      }
      return result;
    })
    .catch(() => undefined);
  return probe;
}

function isDocumentHidden(): boolean {
  return globalThis.document?.visibilityState === "hidden";
}

function isEventTarget(value: unknown): value is EventTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    "addEventListener" in value &&
    typeof value.addEventListener === "function" &&
    "removeEventListener" in value &&
    typeof value.removeEventListener === "function"
  );
}

export function startGatewayDetectionPolling(
  options?: GatewayDetectionPollOptions
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  if (options?.fastPoll) {
    absentSweeps = 0;
    fastPollLoops += 1;
  }

  const clearPendingTimer = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const nextDelayMs = (result: GatewayDetectionState): number | null =>
    getNextProbeDelayMs(result, {
      fastPoll: options?.fastPoll,
      absentSweeps: getAbsentSweepCount(),
      recovering: isRecoveringGatewayDetection(),
    });

  const scheduleNext = (result: GatewayDetectionState): void => {
    clearPendingTimer();
    if (disposed) {
      return;
    }
    const delay = nextDelayMs(result);
    if (delay === null) {
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      if (nextDelayMs(getGatewayDetectionSnapshot()) === null) {
        return;
      }
      ensureGatewayDetection({ force: true })
        .then(scheduleNext)
        .catch(() => undefined);
    }, delay);
  };

  const resume = (result: GatewayDetectionState): void => {
    if (disposed || timer !== undefined) {
      return;
    }
    scheduleNext(result);
  };
  resumeHandlers.add(resume);

  const handleRearmSignal = (): void => {
    if (disposed || timer !== undefined || isDocumentHidden()) {
      return;
    }
    if (!canRearmGatewayDetection()) {
      return;
    }
    rearmGatewayDetection().catch(() => undefined);
  };

  const focusTarget = isEventTarget(globalThis.window)
    ? globalThis.window
    : null;
  const visibilityTarget = isEventTarget(globalThis.document)
    ? globalThis.document
    : null;
  focusTarget?.addEventListener("focus", handleRearmSignal);
  visibilityTarget?.addEventListener("visibilitychange", handleRearmSignal);

  ensureGatewayDetection()
    .then(scheduleNext)
    .catch(() => undefined);

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    if (options?.fastPoll) {
      fastPollLoops = Math.max(0, fastPollLoops - 1);
    }
    clearPendingTimer();
    resumeHandlers.delete(resume);
    focusTarget?.removeEventListener("focus", handleRearmSignal);
    visibilityTarget?.removeEventListener(
      "visibilitychange",
      handleRearmSignal
    );
  };
}

export function useGatewayDetection(
  enabled = true,
  options?: GatewayDetectionPollOptions
): GatewayDetectionState {
  const fastPoll = options?.fastPoll ?? false;
  const state = useSyncExternalStore(
    subscribeGatewayDetection,
    getGatewayDetectionSnapshot,
    () => DEFAULT_STATE
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }
    return startGatewayDetectionPolling({ fastPoll });
  }, [enabled, fastPoll]);

  if (!enabled) {
    return DISABLED_STATE;
  }

  return state;
}

export function resetGatewayDetectionForTests(): void {
  snapshot = DEFAULT_STATE;
  expiresAt = 0;
  inFlight = null;
  absentSweeps = 0;
  fastPollLoops = 0;
  rearmAttempts = 0;
  sawGateway = false;
  listeners.clear();
  resumeHandlers.clear();
}

export function isGatewayDetectionExhausted(
  state: GatewayDetectionState = getGatewayDetectionSnapshot()
): boolean {
  return (
    getNextProbeDelayMs(state, {
      absentSweeps,
      fastPoll: fastPollLoops > 0,
      recovering: sawGateway,
    }) === null
  );
}

export type GatewayDetectionPollOptions = {
  fastPoll?: boolean;
};
