import { clampPercent } from "@repo/api/src/utils/math";
import type {
  RateLimitSnapshot,
  SessionLimitsSnapshot,
} from "../../shared/session-limits-channel.js";
import {
  epochSecondsToIso,
  narrowRateLimitPayload,
} from "./rate-limit-narrow.js";

function toRateLimitFromPercentage(value: unknown): RateLimitSnapshot | null {
  return narrowRateLimitPayload(
    value,
    (v) => {
      let pct: number | null = null;
      if (typeof v.used_percentage === "number") {
        pct = v.used_percentage;
      } else if (typeof v.used_percent === "number") {
        pct = v.used_percent;
      }
      return pct === null ? null : clampPercent(pct);
    },
    (v) => epochSecondsToIso(v.resets_at)
  );
}

export function mapStatuslineRateLimits(
  rateLimits: unknown,
  fetchedAt: string
): SessionLimitsSnapshot {
  const d = (rateLimits ?? {}) as Record<string, unknown>;
  return {
    fiveHour:
      toRateLimitFromPercentage(d.five_hour) ??
      toRateLimitFromPercentage(d.primary),
    sevenDay:
      toRateLimitFromPercentage(d.seven_day) ??
      toRateLimitFromPercentage(d.secondary),
    sevenDayOpus: toRateLimitFromPercentage(d.seven_day_opus),
    sevenDaySonnet: toRateLimitFromPercentage(d.seven_day_sonnet),
    extraUsage: null,
    fetchedAt,
  };
}

function toRateLimitFromStatuslineFile(
  value: unknown
): RateLimitSnapshot | null {
  return narrowRateLimitPayload(
    value,
    (v) =>
      typeof v.utilization === "number" ? clampPercent(v.utilization) : null,
    (v) =>
      typeof v.resetsAt === "string" && v.resetsAt.length > 0
        ? v.resetsAt
        : null
  );
}

export function mapStatuslineSnapshotFile(
  fileSnapshot: unknown,
  fetchedAt: string
): SessionLimitsSnapshot {
  const d =
    fileSnapshot && typeof fileSnapshot === "object"
      ? (fileSnapshot as Record<string, unknown>)
      : {};
  const capturedAt =
    typeof d.fetchedAt === "string" && Number.isFinite(Date.parse(d.fetchedAt))
      ? d.fetchedAt
      : fetchedAt;
  return {
    fiveHour: toRateLimitFromStatuslineFile(d.fiveHour),
    sevenDay: toRateLimitFromStatuslineFile(d.sevenDay),
    sevenDayOpus: null,
    sevenDaySonnet: null,
    extraUsage: null,
    fetchedAt: capturedAt,
  };
}
