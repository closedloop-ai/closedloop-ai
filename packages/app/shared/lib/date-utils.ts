import { DATE_ONLY_REGEX, storedCalendarDay } from "@repo/api/src/constants";
import { differenceInDays } from "date-fns/differenceInDays";
import { differenceInHours } from "date-fns/differenceInHours";
import { differenceInMinutes } from "date-fns/differenceInMinutes";
import { format } from "date-fns/format";
import { isSameDay } from "date-fns/isSameDay";
import { parseISO } from "date-fns/parseISO";

export function parseDateLocal(dateString: string): Date {
  if (DATE_ONLY_REGEX.test(dateString)) {
    const [year, month, day] = dateString.split("-").map(Number);
    return new Date(year, month - 1, day);
  }
  return parseISO(dateString);
}

export function ensureDate(
  date: Date | string | null | undefined
): Date | null {
  if (!date) {
    return null;
  }
  return typeof date === "string" ? parseDateLocal(date) : date;
}

function ensureDateRequired(date: Date | string): Date {
  return typeof date === "string" ? parseDateLocal(date) : date;
}

export function formatRelativeTime(
  date: Date | string,
  options: { now?: Date | number } = {}
): string {
  const dateObj = ensureDateRequired(date);
  const now =
    options.now instanceof Date
      ? options.now
      : new Date(options.now ?? Date.now());
  if (dateObj.getTime() > now.getTime()) {
    return formatFutureRelativeTime(dateObj, now);
  }

  const minutes = differenceInMinutes(now, dateObj);

  if (minutes < 1) {
    return "Just now";
  }
  if (minutes === 1) {
    return "1 min ago";
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }

  const hours = differenceInHours(now, dateObj);
  if (hours === 1) {
    return "1 hour ago";
  }
  if (hours < 24) {
    return `${hours} hours ago`;
  }

  const days = differenceInDays(now, dateObj);
  if (days === 1) {
    return "Yesterday";
  }
  if (days < 7) {
    return `${days} days ago`;
  }

  return formatDate(dateObj);
}

export function formatRelativeTimeOrFallback(
  date: Date | string | null | undefined,
  options: { fallback?: string; now?: Date | number } = {}
): string {
  const parsed = ensureDate(date);
  if (!(parsed && isValidDate(parsed))) {
    return fallbackTimestampLabel(date, options.fallback);
  }
  return formatRelativeTime(parsed, { now: options.now });
}

export function formatDate(date: Date | string): string {
  return format(ensureDateRequired(date), "MMM d, yyyy");
}

export function formatMonthDay(
  date: Date | string,
  options: { now?: Date | number } = {}
): string {
  const parsed = ensureDateRequired(date);
  const now = options.now === undefined ? new Date() : new Date(options.now);
  return parsed.getFullYear() === now.getFullYear()
    ? format(parsed, "MMM d")
    : formatDate(parsed);
}

export function formatDateCompact(date: Date | string): string {
  return format(ensureDateRequired(date), "M/d/yy");
}

export function formatDateTime(date: Date | string): string {
  return format(ensureDateRequired(date), "MMM d, yyyy 'at' h:mm a");
}

export function formatDateTimeOrFallback(
  date: Date | string | null | undefined,
  options: { fallback?: string } = {}
): string {
  const parsed = ensureDate(date);
  if (!(parsed && isValidDate(parsed))) {
    return fallbackTimestampLabel(date, options.fallback);
  }
  return formatDateTime(parsed);
}

export function formatTime(
  date: Date | string,
  options: { includeSeconds?: boolean; hour12?: boolean } = {}
): string {
  return format(ensureDateRequired(date), timeFormatPattern(options));
}

export function formatTimeOrFallback(
  date: Date | string | null | undefined,
  options: {
    includeSeconds?: boolean;
    fallback?: string;
    hour12?: boolean;
  } = {}
): string {
  const parsed = ensureDate(date);
  if (!(parsed && isValidDate(parsed))) {
    return fallbackTimestampLabel(date, options.fallback);
  }
  return formatTime(parsed, {
    hour12: options.hour12,
    includeSeconds: options.includeSeconds,
  });
}

export function formatDateForInput(date: Date | string): string {
  return format(ensureDateRequired(date), "yyyy-MM-dd");
}

function isValidDate(date: Date): boolean {
  return !Number.isNaN(date.getTime());
}

function fallbackTimestampLabel(
  date: Date | string | null | undefined,
  fallback?: string
): string {
  if (fallback !== undefined) {
    return fallback;
  }
  return typeof date === "string" && date.trim() ? date : "-";
}

function formatFutureRelativeTime(dateObj: Date, now: Date): string {
  const minutes = differenceInMinutes(dateObj, now);

  if (minutes < 1) {
    return "Just now";
  }
  if (minutes === 1) {
    return "1 min from now";
  }
  if (minutes < 60) {
    return `${minutes} min from now`;
  }

  const hours = differenceInHours(dateObj, now);
  if (hours === 1) {
    return "1 hour from now";
  }
  if (hours < 24) {
    return `${hours} hours from now`;
  }

  const days = differenceInDays(dateObj, now);
  if (days === 1) {
    return "Tomorrow";
  }
  if (days < 7) {
    return `${days} days from now`;
  }

  return formatDate(dateObj);
}

function timeFormatPattern(options: {
  includeSeconds?: boolean;
  hour12?: boolean;
}): string {
  if (options.hour12 === false) {
    return options.includeSeconds ? "HH:mm:ss" : "HH:mm";
  }
  return options.includeSeconds ? "h:mm:ss a" : "h:mm a";
}

export function formatMonthDayTime(
  date: Date | string,
  options: { includeSeconds?: boolean; hour12?: boolean } = {}
): string {
  return format(
    ensureDateRequired(date),
    `MMM d, ${timeFormatPattern(options)}`
  );
}

export function formatTimeOfDayOrMonthDay(
  date: Date | string,
  options: { now?: Date | number } = {}
): string {
  const parsed = ensureDateRequired(date);
  const now = options.now === undefined ? new Date() : new Date(options.now);
  return isSameDay(parsed, now)
    ? format(parsed, "h:mm a")
    : format(parsed, "MM/dd");
}

export function formatUtcDate(date: Date | string): string {
  return utcCalendarDateFormatter
    .format(typeof date === "string" ? new Date(date) : date)
    .replace(utcWhitespacePattern, " ");
}

export function formatUtcDateRange(
  start: Date,
  end: Date,
  options: { includeTime?: boolean } = {}
): string {
  const formatter = options.includeTime
    ? utcCalendarTimeRangeFormatter
    : utcCalendarDateFormatter;
  return formatter.formatRange(start, end).replace(utcWhitespacePattern, " ");
}

export function formatUtcDateTime(date: Date | string): string {
  if (typeof date === "string" && DATE_ONLY_REGEX.test(date)) {
    return formatUtcDate(date);
  }
  return utcTimestampFormatter
    .format(typeof date === "string" ? new Date(date) : date)
    .replace(utcWhitespacePattern, " ");
}

const utcCalendarDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const utcTimestampFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
  timeZoneName: "short",
});

const utcCalendarTimeRangeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

const utcWhitespacePattern = /\s+/g;

const MINUTES_PER_DAY = 1440;

export function formatMinutesOfDayClock(totalMinutes: number): string {
  const wholeMinutes = Math.floor(totalMinutes);
  const wrapped =
    ((wholeMinutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours24 = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  const period = hours24 < 12 ? "AM" : "PM";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${period}`;
}

export function formatUtcDateForInput(date: Date | string): string {
  if (typeof date === "string" && DATE_ONLY_REGEX.test(date)) {
    return date;
  }
  return storedCalendarDay(ensureDateRequired(date)).toISOString().slice(0, 10);
}

export function parseDateUtc(dateString: string): Date {
  return new Date(`${dateString}T00:00:00.000Z`);
}
