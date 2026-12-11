import type { AgentSessionStartupCatchUp } from "../../../src/shared/startup-catch-up-contract.js";

export type E2eCloudSyncProgress = {
  identified: boolean;
  pendingBackfillSessions: number;
  pendingIncrementalSessions: number;
  backfilling: boolean;
  caughtUp: boolean;
  deadLetteredSessions: number;
  deadLetteredComponents?: number;
  deliveredSessions?: number;
  inFlightTotalSessions?: number;
  startupCatchUp?: AgentSessionStartupCatchUp;
};

export function identifiedCloudSyncProgress(): E2eCloudSyncProgress {
  return {
    identified: true,
    pendingBackfillSessions: 0,
    pendingIncrementalSessions: 0,
    backfilling: false,
    caughtUp: true,
    deadLetteredSessions: 0,
    deadLetteredComponents: 0,
  };
}

export function cloudSyncProgressEnv(
  progress: E2eCloudSyncProgress | undefined
): Record<string, string> {
  return progress
    ? { CL_E2E_CLOUD_SYNC_PROGRESS: JSON.stringify(progress) }
    : {};
}
