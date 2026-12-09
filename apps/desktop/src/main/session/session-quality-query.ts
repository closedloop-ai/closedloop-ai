import {
  DEFAULT_SESSION_QUALITY,
  SESSION_QUALITY_VALUES,
  type SessionQuality,
} from "@repo/api/src/agent-session-filters";

export function coerceSessionQuality(value: unknown): SessionQuality {
  return SESSION_QUALITY_VALUES.includes(value as SessionQuality)
    ? (value as SessionQuality)
    : DEFAULT_SESSION_QUALITY;
}
