import {
  UpdateEvent,
  UpdateFailureReason,
} from "@closedloop-ai/telemetry-contract/app";
import { z } from "zod";
import type { DesktopUpdateEventInput } from "../telemetry/app-otel-runtime-update.js";

export const PendingUpdateAttemptSchema = z
  .object({
    fromVersion: z.string().min(1),
    toVersion: z.string().min(1),
    bootAttempts: z.number().int().min(0),
  })
  .strict();

export type PendingUpdateAttempt = z.infer<typeof PendingUpdateAttemptSchema>;

export const UpdateTelemetryStateSchema = z
  .object({
    pendingAttempt: PendingUpdateAttemptSchema.optional().catch(undefined),
    installedVersion: z.string().min(1).optional().catch(undefined),
    installedVersionFirstSeenAtMs: z
      .number()
      .int()
      .min(0)
      .optional()
      .catch(undefined),
  })
  .loose();

export type UpdateTelemetryState = z.infer<typeof UpdateTelemetryStateSchema>;

const SIGNATURE_ERROR_MARKERS = [
  "code signature",
  "codesign",
  "notariz",
  "signature",
  "not signed",
];
const PERMISSION_ERROR_MARKERS = ["eacces", "eperm", "permission denied"];
const DISK_ERROR_MARKERS = ["enospc", "no space left", "disk full"];
const DOWNLOAD_ERROR_MARKERS = [
  "econnreset",
  "etimedout",
  "enotfound",
  "socket hang up",
  "net::",
  "download",
  "status code 4",
  "status code 5",
];

export function classifyUpdateFailureReason(
  message: string
): UpdateFailureReason {
  const normalized = message.toLowerCase();
  if (SIGNATURE_ERROR_MARKERS.some((marker) => normalized.includes(marker))) {
    return UpdateFailureReason.Signature;
  }
  if (PERMISSION_ERROR_MARKERS.some((marker) => normalized.includes(marker))) {
    return UpdateFailureReason.Permission;
  }
  if (DISK_ERROR_MARKERS.some((marker) => normalized.includes(marker))) {
    return UpdateFailureReason.Disk;
  }
  if (DOWNLOAD_ERROR_MARKERS.some((marker) => normalized.includes(marker))) {
    return UpdateFailureReason.DownloadError;
  }
  return UpdateFailureReason.Unknown;
}

export function resolveUpdateAttemptOutcome(
  attempt: PendingUpdateAttempt,
  currentVersion: string
): DesktopUpdateEventInput {
  const base = {
    fromVersion: attempt.fromVersion,
    toVersion: attempt.toVersion,
    bootAttempts: attempt.bootAttempts,
  };
  if (currentVersion === attempt.toVersion) {
    if (attempt.bootAttempts <= 1) {
      return { ...base, event: UpdateEvent.RestartedOnNewVersion };
    }
    return {
      ...base,
      event: UpdateEvent.RestartFailed,
      failureReason: UpdateFailureReason.CrashOnBoot,
    };
  }
  if (currentVersion === attempt.fromVersion) {
    return {
      ...base,
      event: UpdateEvent.RestartFailed,
      failureReason: UpdateFailureReason.VersionUnchanged,
    };
  }
  return {
    ...base,
    event: UpdateEvent.RestartFailed,
    failureReason: UpdateFailureReason.UnexpectedVersion,
  };
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function resolveCurrentVersionAgeDays(
  firstSeenAtMs: number | undefined,
  nowMs: number
): number | undefined {
  if (firstSeenAtMs === undefined || firstSeenAtMs > nowMs) {
    return undefined;
  }
  return Math.floor((nowMs - firstSeenAtMs) / MS_PER_DAY);
}
