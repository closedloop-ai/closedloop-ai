import { metrics } from "@opentelemetry/api";
import { ATTRIBUTION_ENGINE_FLAG_KEY } from "@repo/api/src/types/attribution-engine-flag";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { FeatureAssignmentDelivery } from "@repo/api/src/types/feature-assignment-delivery";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import {
  readDesktopMainFeatureFlagAssignment,
  subscribeToDesktopMainFeatureFlagAssignment,
} from "../auth/desktop-feature-flag-assignment.js";
import { Observability } from "../telemetry/observability.js";
import { SYNC_METER_NAME } from "../telemetry/sync-batch-counter.js";
import type { SessionFetchOptions } from "../util/api-response-utils.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { AttributionRetryState } from "./attribution-retry.js";
import type { createAttributionStore } from "./attribution-store.js";

type AttributionServiceDeps = SessionFetchOptions & {
  dataDir: string;
  getIdentity(): SignedInUserIdentity | null;
  getTarget(): string | null;
  getSource(): AgentSessionSyncSource | null;
  maySync(): boolean;
  getConsent(): DataSyncLevel;
  serverSupportsAttribution(): boolean;
};

export function createAttributionService(deps: AttributionServiceDeps) {
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let wakeRequested = false;
  let unsubscribe: (() => void) | undefined;
  let replayOwner = "";
  let state: AttributionReplayState = {};

  async function tick(signal: AbortSignal): Promise<number | undefined> {
    const identity = deps.getIdentity();
    const assignment = readDesktopMainFeatureFlagAssignment();
    if (
      !identity ||
      assignment?.subject !== identity.userId ||
      assignment.delivery !== FeatureAssignmentDelivery.Assigned ||
      !assignment.organizationEvaluated?.includes(
        ATTRIBUTION_ENGINE_FLAG_KEY
      ) ||
      assignment.flags[ATTRIBUTION_ENGINE_FLAG_KEY] !== true
    ) {
      return undefined;
    }
    const source = deps.getSource();
    const targetId = deps.getTarget();
    if (!(source && targetId && deps.maySync())) {
      return activeSweepIntervalMs;
    }
    const stillCurrent = () => {
      const current = deps.getIdentity();
      return (
        !signal.aborted &&
        assignment === readDesktopMainFeatureFlagAssignment() &&
        current?.userId === identity.userId &&
        current.organizationId === identity.organizationId &&
        deps.getTarget() === targetId &&
        deps.getSource() === source &&
        deps.maySync()
      );
    };
    const { replayAttribution } = await loadReplay();
    if (!stillCurrent()) {
      return undefined;
    }
    const owner = JSON.stringify([
      identity.organizationId,
      identity.userId,
      targetId,
    ]);
    if (owner !== replayOwner) {
      replayOwner = owner;
      state = {};
    }
    const worked = await replayAttribution({
      state,
      deps,
      identity,
      source,
      targetId,
      stillCurrent,
      signal,
      reportStatus: reportAttributionStatus,
      reportRevisionAdoption,
    });
    const nextRetry = Math.min(
      state.negotiation?.nextAttemptAt ?? Number.POSITIVE_INFINITY,
      state.nextReplayAttemptAt ?? Number.POSITIVE_INFINITY
    );
    if (Number.isFinite(nextRetry)) {
      const delay = Math.max(activeSweepIntervalMs, nextRetry - Date.now());
      return Math.min(
        worked ? activeSweepIntervalMs : idleSweepIntervalMs,
        delay
      );
    }
    return worked ? activeSweepIntervalMs : idleSweepIntervalMs;
  }

  function wake(): void {
    clearTimeout(timer);
    timer = undefined;
    if (running) {
      wakeRequested = true;
    } else {
      schedule(0);
    }
  }

  function schedule(delay: number): void {
    const signal = controller?.signal;
    if (!signal || timer || running) {
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      running = true;
      tick(signal)
        .then((delay) => finish(signal, delay))
        .catch(() => {
          if (controller?.signal === signal) {
            reportAttributionStatus("Attribution processing failed");
            finish(signal, idleSweepIntervalMs);
          }
        });
    }, delay);
    timer.unref();
  }

  function finish(signal: AbortSignal, delay?: number): void {
    if (controller?.signal !== signal) {
      return;
    }
    running = false;
    if (wakeRequested) {
      wakeRequested = false;
      schedule(0);
    } else if (delay !== undefined) {
      schedule(delay);
    }
  }

  return {
    start() {
      if (!controller) {
        controller = new AbortController();
        unsubscribe = subscribeToDesktopMainFeatureFlagAssignment(wake);
      }
      wake();
    },
    stop() {
      controller?.abort();
      controller = undefined;
      unsubscribe?.();
      unsubscribe = undefined;
      running = false;
      wakeRequested = false;
      replayOwner = "";
      state = {};
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

type AttributionReplayState = {
  store?: ReturnType<typeof createAttributionStore>;
  negotiation?: AttributionRetryState;
  nextReplayAttemptAt?: number;
  lastAttempted?: string;
};

export function rememberAttributionDeadline(
  state: AttributionReplayState,
  deadline: number | undefined
): void {
  if (deadline !== undefined && deadline > Date.now()) {
    state.nextReplayAttemptAt = Math.min(
      state.nextReplayAttemptAt ?? deadline,
      deadline
    );
  }
}

export type AttributionReplayContext = {
  state: AttributionReplayState;
  deps: AttributionServiceDeps;
  identity: SignedInUserIdentity;
  source: AgentSessionSyncSource;
  targetId: string;
  stillCurrent(): boolean;
  signal: AbortSignal;
  reportStatus(message: string): void;
  reportRevisionAdoption(): void;
};

function reportRevisionAdoption(): void {
  try {
    metrics
      .getMeter(SYNC_METER_NAME)
      .createCounter("sync.attribution.revision_adoption.count")
      .add(1);
  } catch {}
}

function reportAttributionStatus(message: string): void {
  Observability.getTelemetryEmitter().emit({
    severity: "warn",
    category: "sync.attribution.deferred",
    message,
  });
}

const activeSweepIntervalMs = 30_000;
const idleSweepIntervalMs = 5 * 60_000;
const loadReplay = () => import("./attribution-replay.js");
