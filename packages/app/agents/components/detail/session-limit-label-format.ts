import type {
  SessionTraceThrottleSource,
  SyncedAgentSessionEvent,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { isRecord } from "@repo/lib/harness/type-guards";

const LIMIT_LABEL_SPLIT_REGEX = /[-_.\s]+/;

const LIMIT_SIGNAL_TEXT_REGEX =
  /(?:session[-_.\s]?limit|usage[-_.\s]?limit|rate[-_.\s]?limit|rate limited|throttl|\b429\b)/i;
const LIMIT_DATA_TEXT_KEYS = [
  "type",
  "limitKind",
  "code",
  "errorCode",
  "status",
  "statusCode",
] as const;

export function formatThrottleDuration(value: number): string | null {
  if (!(Number.isFinite(value) && value > 0)) {
    return null;
  }
  if (value < 1) {
    return "<1m";
  }
  return `${Math.round(value)}m`;
}

export function formatLimitLabelText(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed
    .split(LIMIT_LABEL_SPLIT_REGEX)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function formatStatusCodeLabel(
  value: number | null | undefined
): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return `HTTP ${value}`;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function formatThrottleSourceLimitLabel(
  source: SessionTraceThrottleSource
): string {
  const title =
    formatLimitLabelText(source.limitKind) ??
    formatLimitLabelText(source.errorCode) ??
    formatLimitLabelText(source.sourceType) ??
    "Session limit";
  const details = [
    source.provider,
    formatStatusCodeLabel(source.statusCode),
  ].filter(isNonEmptyString);
  if (details.length > 0) {
    return `${title} (${details.join(", ")})`;
  }
  return title;
}

export function getSessionEventLimitLabel(
  event: SyncedAgentSessionEvent
): string | null {
  const dataText = getLimitDataText(event.data);
  const matched = firstLimitText([event.eventType, dataText]);
  if (!matched) {
    return null;
  }
  return preferLimitLabel(
    formatLimitLabelText(event.eventType) ?? dataText,
    matched
  );
}

export function getTurnEventLimitLabel(item: TurnItem): string | null {
  if (item.type !== "event") {
    return null;
  }
  const matched = item.dot === "r" ? firstLimitText([item.tag]) : null;
  if (!matched) {
    return null;
  }
  return preferLimitLabel(item.tag, matched);
}

export function getTurnItemTimestamp(item: TurnItem): string | null {
  if ("t" in item && typeof item.t === "string") {
    return item.t;
  }
  return null;
}

function firstLimitText(values: readonly (string | null | undefined)[]) {
  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }
    const trimmed = value.trim();
    if (trimmed && LIMIT_SIGNAL_TEXT_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function getLimitDataText(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  const values: string[] = [];
  for (const key of LIMIT_DATA_TEXT_KEYS) {
    const field = value[key];
    if (key === "statusCode" && typeof field === "number") {
      values.push(`HTTP ${field}`);
      continue;
    }
    if (typeof field === "string") {
      values.push(field);
      continue;
    }
    if (typeof field === "number") {
      values.push(String(field));
    }
  }
  if (values.length === 0) {
    return null;
  }
  return values.join(" ");
}

function preferLimitLabel(
  preferred: string | null | undefined,
  matched: string
): string {
  const trimmed = preferred?.trim();
  if (trimmed && LIMIT_SIGNAL_TEXT_REGEX.test(trimmed)) {
    return trimmed;
  }
  return matched;
}
