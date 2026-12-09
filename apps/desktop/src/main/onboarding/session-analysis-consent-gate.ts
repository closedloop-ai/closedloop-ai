import {
  hasAnsweredSyncConsent,
  type SyncConsentRecord,
} from "../../shared/sync-consent.js";

export type SessionAnalysisConsentGateDeps = {
  hasAgreedToSessionAnalysis: () => boolean;
};

export type SessionAnalysisConsentReads = {
  getSessionAnalysisAgreed: () => boolean;
  getSyncConsentRecord: () => SyncConsentRecord;
  hasSyncObservabilityTierBeenSet: () => boolean;
};

export function hasAgreedToSessionAnalysis(
  reads: SessionAnalysisConsentReads
): boolean {
  return (
    reads.getSessionAnalysisAgreed() ||
    hasAnsweredSyncConsent(reads.getSyncConsentRecord()) ||
    !reads.hasSyncObservabilityTierBeenSet()
  );
}

export class SessionAnalysisConsentGate {
  private readonly deps: SessionAnalysisConsentGateDeps;
  private released = false;
  private disposed = false;
  private waiters: Array<(granted: boolean) => void> = [];

  constructor(deps: SessionAnalysisConsentGateDeps) {
    this.deps = deps;
  }

  whenGranted(): Promise<boolean> {
    if (this.disposed) {
      return Promise.resolve(false);
    }
    if (this.released || this.deps.hasAgreedToSessionAnalysis()) {
      this.released = true;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  isGranted(): boolean {
    if (this.disposed) {
      return false;
    }
    if (this.released || this.deps.hasAgreedToSessionAnalysis()) {
      this.released = true;
      return true;
    }
    return false;
  }

  reconcile(): void {
    if (this.released || !this.deps.hasAgreedToSessionAnalysis()) {
      return;
    }
    this.released = true;
    this.settle(true);
  }

  dispose(): void {
    this.disposed = true;
    this.settle(false);
  }

  private settle(granted: boolean): void {
    const pending = this.waiters;
    this.waiters = [];
    for (const resolve of pending) {
      resolve(granted);
    }
  }
}

export type SessionAnalysisConsentGateOptions = {
  isGoldenMode: () => boolean;
  isShuttingDown: () => boolean;
  logWarning: (message: string) => void;
  settings: () => SessionAnalysisConsentReads;
};

export type BootCollectorStarter = { startCollectors: () => void };

export function createSessionAnalysisConsentGate(
  options: SessionAnalysisConsentGateOptions
) {
  const gate = new SessionAnalysisConsentGate({
    hasAgreedToSessionAnalysis: () =>
      options.isGoldenMode() || hasAgreedToSessionAnalysis(options.settings()),
  });
  return {
    startCollectorsWhenAgreed(runtime: BootCollectorStarter): void {
      gate
        .whenGranted()
        .then((granted) => {
          if (!granted || options.isShuttingDown()) {
            return;
          }
          runtime.startCollectors();
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : String(error);
          options.logWarning(
            `Collector start after analysis consent failed: ${message}`
          );
        });
    },
    restartCollectorsIfAgreed(
      restart: () => Promise<void> | undefined
    ): Promise<void> | undefined {
      if (!gate.isGranted()) {
        return undefined;
      }
      return restart();
    },
    reconcile: () => gate.reconcile(),
    dispose: () => gate.dispose(),
  };
}
