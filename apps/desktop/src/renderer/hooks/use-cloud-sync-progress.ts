import type { UploadQueueCounts } from "@repo/app/shared/components/upload-queue-view";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  type CloudSyncBacklog,
  CloudSyncBacklogState,
  resolveCloudSyncBacklog,
} from "../../shared/cloud-read-readiness-contract";
import type { AgentSessionStartupCatchUp } from "../../shared/startup-catch-up-contract";
import { DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY } from "../../shared/stopped-lane-readiness-flag";
import {
  describeAllLaneRemainders,
  describeItemsRemaining,
  describeLaneRemainders,
  describeUndeliverableItems,
} from "../components/import-progress-display";
import { uploadQueueCounts } from "../components/sessions/cloud-sync-pending-sessions";
import { parseCloudReadReadinessBacklog } from "./parse-cloud-read-readiness";
import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

export type CloudSyncProgress = {
  identified: boolean;
  pendingBackfillSessions: number;
  pendingIncrementalSessions: number;
  deliveredSessions?: number | null;
  inFlightTotalSessions?: number | null;
  sendingSessions?: number | null;
  backfilling: boolean;
  caughtUp: boolean;
  deadLetteredSessions: number;
  deadLetteredComponents?: number;
  startupCatchUp?: AgentSessionStartupCatchUp;
};

export function parseCloudSync(status: unknown): CloudSyncProgress | null {
  return readRuntimeStatus(status).cloudSync ?? null;
}

const UNKNOWN_BACKLOG: CloudSyncBacklog = resolveCloudSyncBacklog(null);

export function parseCloudSyncBacklog(status: unknown): CloudSyncBacklog {
  return parseCloudReadReadinessBacklog(
    readRuntimeStatus(status).cloudReadReadiness
  );
}

export function parseStrictCloudSyncBacklog(status: unknown): CloudSyncBacklog {
  return parseCloudReadReadinessBacklog(
    readRuntimeStatus(status).cloudReadReadiness,
    { strictLaneReadiness: true }
  );
}

export type CloudSyncStatusTone = "pending" | "success" | "warning" | "muted";
export type CloudSyncStatusDescription = {
  label: string;
  detail: string;
  tone: CloudSyncStatusTone;
};

export function describeCloudSyncStatus(
  progress: CloudSyncProgress | null,
  backlog: CloudSyncBacklog
): CloudSyncStatusDescription {
  if (progress === null || !progress.identified) {
    return { label: "—", detail: "Not connected to the cloud", tone: "muted" };
  }
  const couldNotSyncDetail = describeCouldNotSync(progress, backlog);
  switch (backlog.state) {
    case CloudSyncBacklogState.Drained:
      return couldNotSyncDetail
        ? {
            label: "Synced with issues",
            detail: couldNotSyncDetail,
            tone: "warning",
          }
        : {
            label: "Up to date",
            detail: "Your history is synced to your workspace",
            tone: "success",
          };
    case CloudSyncBacklogState.Outstanding:
      return describeOutstandingBacklog(backlog, couldNotSyncDetail);
    case CloudSyncBacklogState.Abandoned:
      return {
        label: "Synced with issues",
        detail: couldNotSyncDetail ?? "",
        tone: "warning",
      };
    case CloudSyncBacklogState.Unknown:
      return describeUnverifiedBacklog(couldNotSyncDetail);
    default: {
      const unhandled: never = backlog.state;
      return describeUnverifiedBacklog(couldNotSyncDetail, unhandled);
    }
  }
}

function describeUnverifiedBacklog(
  couldNotSyncDetail: string | null,
  _unhandled?: never
): CloudSyncStatusDescription {
  if (couldNotSyncDetail) {
    return {
      label: "Sync issues",
      detail: `${couldNotSyncDetail} Still checking whether the rest of your history is synced.`,
      tone: "warning",
    };
  }
  return {
    label: "Checking…",
    detail: "Checking whether your history is fully synced",
    tone: "muted",
  };
}

export function useCloudSyncProgress(
  active: boolean
): CloudSyncProgress | null {
  return useRuntimeStatusValue(active, parseCloudSync);
}

export function useCloudSyncBacklog(active: boolean): CloudSyncBacklog {
  const strictLaneReadiness = useFeatureFlagEnabledOptional(
    DESKTOP_STOPPED_LANE_READINESS_FEATURE_FLAG_KEY
  );
  return (
    useRuntimeStatusValue(
      active,
      strictLaneReadiness ? parseStrictCloudSyncBacklog : parseCloudSyncBacklog
    ) ?? UNKNOWN_BACKLOG
  );
}

function describeCouldNotSync(
  progress: CloudSyncProgress,
  backlog: CloudSyncBacklog
): string | null {
  const deadLettered = Math.max(
    sanitizeDeadLetterCount(backlog.deadLetteredCount),
    sanitizeDeadLetterCount(progress.deadLetteredSessions) +
      sanitizeDeadLetterCount(progress.deadLetteredComponents)
  );
  if (deadLettered <= 0) {
    return null;
  }
  return describeUndeliverableItems(deadLettered);
}

function sanitizeDeadLetterCount(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function describeOutstandingBacklog(
  backlog: CloudSyncBacklog,
  couldNotSyncDetail: string | null
): CloudSyncStatusDescription {
  const remaining = backlog.itemsRemaining ?? 0;
  const approx = backlog.itemsRemainingIsLowerBound ? "+" : "";
  const laneCopy = describeLaneRemainders(backlog.laneRemainders);
  const label = laneCopy
    ? `Syncing (${laneCopy} left)`
    : `Syncing (${remaining.toLocaleString()}${approx} left)`;
  const noun =
    describeAllLaneRemainders(backlog.laneRemainders) ??
    describeItemsRemaining(remaining, backlog.itemsRemainingIsLowerBound);
  const detail = `${noun} still to upload to your workspace.`;
  if (couldNotSyncDetail) {
    return {
      label,
      detail: `${detail} ${couldNotSyncDetail}`,
      tone: "warning",
    };
  }
  return { label, detail, tone: "pending" };
}

export function useUploadQueueCounts(
  active: boolean
): UploadQueueCounts | null {
  return uploadQueueCounts(useCloudSyncProgress(active));
}
