import type { HarnessCollector } from "../types.js";
import { willSourceBeRescanned } from "./collector-pending-sources.js";

export type PassSessionLedger = {
  noteImported(sessionId: string): void;
  isSourceDurable(source: string, yieldedNoSession?: boolean): boolean;
  sinkStillHolds(sessionId: string): boolean;
};

export function createPassSessionLedger(
  collector: HarnessCollector,
  existingSessionIds: ReadonlySet<string> | undefined
): PassSessionLedger {
  const importedThisPass = new Set<string>();
  return {
    noteImported(sessionId: string): void {
      importedThisPass.add(sessionId);
    },
    isSourceDurable(source: string, yieldedNoSession = false): boolean {
      return !willSourceBeRescanned(
        collector,
        source,
        existingSessionIds,
        importedThisPass,
        yieldedNoSession
      );
    },
    sinkStillHolds(sessionId: string): boolean {
      return (
        existingSessionIds === undefined ||
        existingSessionIds.has(sessionId) ||
        importedThisPass.has(sessionId)
      );
    },
  };
}
