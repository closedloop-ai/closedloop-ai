import {
  CloudSocketDegradedReason,
  CloudSocketState,
} from "../../shared/cloud-socket-error";
import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

export const CloudStatusKind = {
  ...CloudSocketState,
  Unknown: "unknown",
} as const;

export type CloudStatusKind =
  (typeof CloudStatusKind)[keyof typeof CloudStatusKind];

export type CloudStatus =
  | {
      kind: typeof CloudStatusKind.Degraded;
      error: string;
      reason?: CloudSocketDegradedReason;
    }
  | { kind: typeof CloudStatusKind.Disabled; reason: string }
  | { kind: typeof CloudStatusKind.Idle }
  | { kind: typeof CloudStatusKind.Online }
  | { kind: typeof CloudStatusKind.Unknown };

const IDLE_CLOUD_STATUS: CloudStatus = { kind: CloudStatusKind.Idle };
const ONLINE_CLOUD_STATUS: CloudStatus = { kind: CloudStatusKind.Online };
const UNKNOWN_CLOUD_STATUS: CloudStatus = { kind: CloudStatusKind.Unknown };
const DEFAULT_CLOUD_CONNECTION_ERROR = "Cloud connection failed";
const DEFAULT_CLOUD_DISABLED_REASON = "Cloud connection is off";

export function parseCloudStatus(status: unknown): CloudStatus | null {
  const cloudStatus = readRuntimeStatus(status).cloudStatus;
  if (cloudStatus === undefined || cloudStatus === null) {
    return null;
  }
  if (
    typeof cloudStatus !== "object" ||
    !("state" in cloudStatus) ||
    typeof cloudStatus.state !== "string"
  ) {
    return UNKNOWN_CLOUD_STATUS;
  }
  if (cloudStatus.state === CloudStatusKind.Disabled) {
    const reason =
      "reason" in cloudStatus &&
      typeof cloudStatus.reason === "string" &&
      cloudStatus.reason.trim().length > 0
        ? cloudStatus.reason
        : DEFAULT_CLOUD_DISABLED_REASON;
    return { kind: CloudStatusKind.Disabled, reason };
  }
  if (cloudStatus.state === CloudStatusKind.Idle) {
    return IDLE_CLOUD_STATUS;
  }
  if (cloudStatus.state === CloudStatusKind.Online) {
    return ONLINE_CLOUD_STATUS;
  }
  if (cloudStatus.state === CloudStatusKind.Degraded) {
    const error =
      "error" in cloudStatus &&
      typeof cloudStatus.error === "string" &&
      cloudStatus.error.trim().length > 0
        ? cloudStatus.error
        : DEFAULT_CLOUD_CONNECTION_ERROR;
    const reason = readDegradedReason(cloudStatus);
    return reason
      ? { kind: CloudStatusKind.Degraded, error, reason }
      : { kind: CloudStatusKind.Degraded, error };
  }
  return UNKNOWN_CLOUD_STATUS;
}

export function useCloudStatus(active: boolean): CloudStatus | null {
  return useRuntimeStatusValue(active, parseCloudStatus);
}

function readDegradedReason(
  cloudStatus: object
): CloudSocketDegradedReason | null {
  if (!("reason" in cloudStatus)) {
    return null;
  }
  return (
    Object.values(CloudSocketDegradedReason).find(
      (known) => known === cloudStatus.reason
    ) ?? null
  );
}
