import type {
  RateLimitSnapshot,
  SessionLimitsSnapshot,
} from "../../shared/session-limits-channel.js";
import {
  epochSecondsToIso,
  narrowRateLimitPayload,
} from "./rate-limit-narrow.js";

function toResetsAt(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  return epochSecondsToIso(value);
}

function toRateLimit(value: unknown): RateLimitSnapshot | null {
  return narrowRateLimitPayload(
    value,
    (v) => (typeof v.utilization === "number" ? v.utilization : null),
    (v) => toResetsAt(v.resets_at)
  );
}

export function mapUtilizationResponse(
  json: unknown,
  fetchedAt: string
): SessionLimitsSnapshot {
  const d = (json ?? {}) as Record<string, unknown>;
  const extraRaw = d.extra_usage as Record<string, unknown> | undefined | null;
  const extraUsage = extraRaw
    ? {
        isEnabled: extraRaw.is_enabled === true,
        monthlyLimitUsd:
          typeof extraRaw.monthly_limit === "number"
            ? extraRaw.monthly_limit / 100
            : null,
        usedCreditsUsd:
          typeof extraRaw.used_credits === "number"
            ? extraRaw.used_credits / 100
            : null,
        utilization:
          typeof extraRaw.utilization === "number"
            ? extraRaw.utilization
            : null,
      }
    : null;

  return {
    fiveHour: toRateLimit(d.five_hour),
    sevenDay: toRateLimit(d.seven_day),
    sevenDayOpus: toRateLimit(d.seven_day_opus),
    sevenDaySonnet: toRateLimit(d.seven_day_sonnet),
    extraUsage,
    fetchedAt,
  };
}
