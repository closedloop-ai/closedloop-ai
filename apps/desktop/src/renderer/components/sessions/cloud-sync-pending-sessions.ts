import type { UploadQueueCounts } from "@repo/app/shared/components/upload-queue-view";
import type { CloudSyncProgress } from "../../hooks/use-cloud-sync-progress";

export function pendingSessions(
  progress: CloudSyncProgress | null
): number | null {
  if (progress === null || !progress.identified) {
    return null;
  }
  const backfill = countOrNull(progress.pendingBackfillSessions);
  const incremental = countOrNull(progress.pendingIncrementalSessions);
  if (backfill === null || incremental === null) {
    return null;
  }
  return backfill + incremental;
}

export function countOrNull(value: number): number | null {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

export function deliveredSessions(
  progress: CloudSyncProgress | null
): number | null {
  if (progress === null || !progress.identified) {
    return null;
  }
  return optionalCountOrNull(progress.deliveredSessions);
}

export function inFlightTotalSessions(
  progress: CloudSyncProgress | null
): number | null {
  if (progress === null || !progress.identified) {
    return null;
  }
  return optionalCountOrNull(progress.inFlightTotalSessions);
}

export function resolveSyncCounter(input: {
  delivered: number | null;
  total: number | null;
}): SyncCounter | null {
  if (input.delivered === null || input.total === null || input.total <= 0) {
    return null;
  }
  return { completed: input.delivered, total: input.total };
}

export type SyncCounter = {
  completed: number;
  total: number;
};

function optionalCountOrNull(value: number | null | undefined): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  return countOrNull(value);
}

export function uploadQueueCounts(
  progress: CloudSyncProgress | null
): UploadQueueCounts | null {
  const pending = pendingSessions(progress);
  if (progress === null || pending === null) {
    return null;
  }
  const inFlight = optionalCountOrNull(progress.sendingSessions);
  const failed = countOrNull(progress.deadLetteredSessions);
  if (inFlight === null || failed === null || inFlight > pending) {
    return null;
  }
  return { queued: pending - inFlight, inFlight, failed };
}

export function startupCatchUpCounter(
  progress: CloudSyncProgress | null
): SyncCounter | null {
  const catchUp =
    progress?.identified === true ? progress.startupCatchUp : undefined;
  if (catchUp === undefined) {
    return null;
  }
  const delivered = countOrNull(catchUp.deliveredSessions);
  const total = countOrNull(catchUp.totalSessions);
  if (delivered === null || total === null || delivered > total) {
    return null;
  }
  return resolveSyncCounter({ delivered, total });
}
