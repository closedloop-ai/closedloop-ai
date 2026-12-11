import {
  resolveSessionDurationLifecycle,
  SessionDurationLifecycle,
} from "@repo/api/src/types/session-status";
import { formatDuration } from "@repo/app/shared/lib/format-utils";

export function resolveSessionDurationEnd(
  endedAt: Date | string | null | undefined,
  lastActivityAt: Date | string | null | undefined,
  updatedAt?: Date | string | null | undefined
): Date | string | null {
  return lastActivityAt ?? endedAt ?? updatedAt ?? null;
}

export type SessionDurationWindow =
  | { readonly kind: "running" }
  | { readonly kind: "ended"; readonly end: Date | string }
  | { readonly kind: "unmeasurable" };

export function resolveSessionDurationWindow(
  status: string | null | undefined,
  endedAt: Date | string | null | undefined
): SessionDurationWindow {
  if (
    resolveSessionDurationLifecycle(status) === SessionDurationLifecycle.Running
  ) {
    return { kind: "running" };
  }
  return endedAt == null
    ? { kind: "unmeasurable" }
    : { kind: "ended", end: endedAt };
}

export const SESSION_DURATION_RUNNING_DETAIL = "Start to now";

export const SESSION_DURATION_ENDED_DETAIL = "Start to end";

export function resolveSessionDurationDetail(
  window: SessionDurationWindow
): string | null {
  if (window.kind === "unmeasurable") {
    return null;
  }
  return window.kind === "running"
    ? SESSION_DURATION_RUNNING_DETAIL
    : SESSION_DURATION_ENDED_DETAIL;
}

export function resolveSessionTimelineAxisEnd(
  endedAt: Date | string | null | undefined,
  lastActivityAt: Date | string | null | undefined,
  updatedAt?: Date | string | null | undefined
): Date | string | null {
  const latestActivityBound = pickLaterInstant(endedAt, lastActivityAt);
  return latestActivityBound ?? updatedAt ?? null;
}

export const SESSION_TIMELINE_AXIS_SPAN_PREFIX = "calendar span";

export const SESSION_TIMELINE_AXIS_SPAN_TITLE =
  "Calendar time between the first and last event on this axis. The Duration metric counts something different, so the two can differ.";

function pickLaterInstant(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined
): Date | string | null {
  const aMs = toInstantMs(a);
  const bMs = toInstantMs(b);
  if (aMs === null) {
    return bMs === null ? null : (b ?? null);
  }
  if (bMs === null) {
    return a ?? null;
  }
  return bMs > aMs ? (b ?? null) : (a ?? null);
}

function toInstantMs(value: Date | string | null | undefined): number | null {
  if (value == null) {
    return null;
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}
export function resolveSessionWallClockMs(
  startedAt: Date | string | null | undefined,
  window: SessionDurationWindow,
  nowMs: number
): number | null {
  if (window.kind === "unmeasurable") {
    return null;
  }
  const startMs = toInstantMs(startedAt);
  if (startMs === null) {
    return null;
  }
  const endMs = window.kind === "running" ? nowMs : toInstantMs(window.end);
  if (endMs === null || !Number.isFinite(endMs)) {
    return null;
  }
  const spanMs = endMs - startMs;
  return spanMs > 0 ? spanMs : null;
}

export function resolveSessionWallClockLabel(
  startedAt: Date | string | null | undefined,
  window: SessionDurationWindow,
  nowMs: number
): string | null {
  const spanMs = resolveSessionWallClockMs(startedAt, window, nowMs);
  if (spanMs === null) {
    return null;
  }
  return formatDuration(EPOCH, new Date(spanMs));
}

const EPOCH = new Date(0);

export const SESSION_DURATION_TICK_MS = 30 * 1000;

export function toSessionInstant(
  value: Date | string | null | undefined
): Date | null {
  const ms = toInstantMs(value);
  return ms === null ? null : new Date(ms);
}
