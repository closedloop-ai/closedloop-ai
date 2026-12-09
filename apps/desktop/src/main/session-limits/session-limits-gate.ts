import { DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY } from "../../shared/feature-flags-labs-detail.js";
import {
  isDesktopMainFeatureFlagEnabled,
  subscribeToDesktopMainFeatureFlagAssignment,
} from "../auth/desktop-feature-flag-assignment.js";

export type SessionLimitsProducers = {
  start: () => Promise<void>;
};

export type SessionLimitsGateDeps = {
  getProducers: () => SessionLimitsProducers | null;
  isShuttingDown: () => boolean;
  logWarning: (message: string) => void;
};

export type SessionLimitsGate = {
  isUsageCaptureEnabled(): boolean;
  reconcile(): Promise<void>;
  dispose(): void;
};

export function createSessionLimitsGate(
  deps: SessionLimitsGateDeps
): SessionLimitsGate {
  let unsubscribe: (() => void) | null = null;
  let disposed = false;
  let started = false;
  let chain: Promise<void> = Promise.resolve();

  const isUsageCaptureEnabled = (): boolean =>
    isDesktopMainFeatureFlagEnabled(
      DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY
    );

  const step = async (): Promise<void> => {
    if (deps.isShuttingDown() || started || !isUsageCaptureEnabled()) {
      return;
    }
    const producers = deps.getProducers();
    if (!producers) {
      return;
    }
    try {
      await producers.start();
      started = true;
    } catch (error) {
      deps.logWarning(
        `Failed to start session-limit producers: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const reconcile = (): Promise<void> => {
    if (!(unsubscribe || disposed)) {
      unsubscribe = subscribeToDesktopMainFeatureFlagAssignment(() => {
        reconcile().catch(() => undefined);
      });
    }
    chain = chain.then(step);
    return chain;
  };

  return {
    isUsageCaptureEnabled,
    reconcile,
    dispose() {
      disposed = true;
      unsubscribe?.();
      unsubscribe = null;
    },
  };
}
