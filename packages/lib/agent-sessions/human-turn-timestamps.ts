import { isHeadlessSession } from "../session-trace/headless";

export const HUMAN_TURN_TIMESTAMPS_METADATA_KEY = "humanTurnTimestamps";

export const MAX_METADATA_HUMAN_TURN_TIMESTAMPS = 1000;

export const MAX_HUMAN_TURN_TIMESTAMP_CHARS = 40;

const HUMAN_TURN_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,12})?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;

const HUMAN_TURN_TIMESTAMP_CALENDAR =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;

const MAX_TIMESTAMP_OFFSET_HOURS = 15;
const MAX_TIMESTAMP_OFFSET_MINUTES = 59;

export function isHumanTurnTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_HUMAN_TURN_TIMESTAMP_CHARS &&
    HUMAN_TURN_TIMESTAMP_PATTERN.test(value) &&
    isRealCalendarInstant(value)
  );
}

function isRealCalendarInstant(value: string): boolean {
  const match = HUMAN_TURN_TIMESTAMP_CALENDAR.exec(value);
  if (!match) {
    return false;
  }
  if (!isRealOffset(value)) {
    return false;
  }
  const [, year, month, day, hour, minute, second] = match;
  const utc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour ?? 0),
    Number(minute ?? 0),
    Number(second ?? 0)
  );
  if (!Number.isFinite(utc)) {
    return false;
  }
  const parsed = new Date(utc);
  return (
    parsed.getUTCFullYear() === Number(year) &&
    parsed.getUTCMonth() === Number(month) - 1 &&
    parsed.getUTCDate() === Number(day) &&
    parsed.getUTCHours() === Number(hour ?? 0) &&
    parsed.getUTCMinutes() === Number(minute ?? 0) &&
    parsed.getUTCSeconds() === Number(second ?? 0)
  );
}

function isRealOffset(value: string): boolean {
  const match = OFFSET_BEARING_HUMAN_TURN_TIMESTAMP.exec(value);
  if (!match) {
    return true;
  }
  const [, , , , , offsetHours, offsetMinutes] = match;
  return (
    Number(offsetHours) <= MAX_TIMESTAMP_OFFSET_HOURS &&
    Number(offsetMinutes ?? 0) <= MAX_TIMESTAMP_OFFSET_MINUTES
  );
}

export function collectHumanTurnUnits(
  messages: unknown,
  headless: boolean
): string[] {
  if (headless || !Array.isArray(messages)) {
    return [];
  }
  const units: string[] = [];
  for (const el of messages) {
    if (typeof el !== "object" || el === null || Array.isArray(el)) {
      continue;
    }
    const { role, timestamp } = el as {
      role?: unknown;
      timestamp?: unknown;
    };
    if (role !== "human") {
      continue;
    }
    if (isForkReplayedMessage(el)) {
      continue;
    }
    if (typeof timestamp !== "string" && typeof timestamp !== "number") {
      continue;
    }
    units.push(String(timestamp));
  }
  return units;
}

export function deriveHumanTurnTimestamps(metadata: unknown): string[] | null {
  return deriveTurnTimestamps(
    metadata,
    collectHumanTurnUnits,
    MAX_METADATA_HUMAN_TURN_TIMESTAMPS
  );
}

const OFFSET_BEARING_HUMAN_TURN_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.(\d{1,12}))?([+-])(\d{2}):?(\d{2})?$/;

export function toUtcHumanTurnTimestamp(value: string): string | null {
  const match = OFFSET_BEARING_HUMAN_TURN_TIMESTAMP.exec(value);
  if (!match) {
    return value;
  }
  const [, date, time, fraction, sign, offsetHours, offsetMinutes] = match;
  const wallClock = Date.parse(
    `${date}T${time}${fraction ? `.${fraction.slice(0, 3)}` : ""}Z`
  );
  if (!Number.isFinite(wallClock)) {
    return null;
  }
  const offsetMs =
    (Number(offsetHours) * 60 + Number(offsetMinutes ?? 0)) *
    60_000 *
    (sign === "-" ? -1 : 1);
  return new Date(wallClock - offsetMs).toISOString();
}

export function isForkReplayedMessage(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return (value as { isForkReplayed?: unknown }).isForkReplayed === true;
}

export function deriveTurnTimestamps(
  metadata: unknown,
  collectUnits: (messages: unknown, headless: boolean) => string[],
  maxEntries: number
): string[] | null {
  if (typeof metadata !== "object" || metadata === null) {
    return null;
  }
  const meta = metadata as {
    entrypoint?: unknown;
    permissionMode?: unknown;
    messages?: unknown;
  };
  const headless = isHeadlessSession({
    entrypoint: typeof meta.entrypoint === "string" ? meta.entrypoint : null,
    permissionMode:
      typeof meta.permissionMode === "string" ? meta.permissionMode : null,
  });
  const units = collectUnits(meta.messages, headless);
  if (units.length > maxEntries) {
    return null;
  }
  const carried: string[] = [];
  for (const unit of units) {
    if (!isHumanTurnTimestamp(unit)) {
      return null;
    }
    const utc = toUtcHumanTurnTimestamp(unit);
    if (utc === null) {
      return null;
    }
    carried.push(utc);
  }
  return carried;
}
