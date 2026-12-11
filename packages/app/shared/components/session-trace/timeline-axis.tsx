"use client";

import type { SessionSpan } from "@repo/api/src/types/agent-session";
import type { SessionTimelineWindowState } from "@repo/app/shared/components/session-trace/use-session-timeline-window";
import {
  ensureDate,
  formatMonthDayTime,
  formatTime,
} from "@repo/app/shared/lib/date-utils";
import {
  SESSION_TIMELINE_AXIS_SPAN_PREFIX,
  SESSION_TIMELINE_AXIS_SPAN_TITLE,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { isSameDay } from "date-fns/isSameDay";

export function SessionTimelineAxis({
  axisDurationLabel,
  span,
}: Readonly<{
  axisDurationLabel: string;
  span: SessionSpan;
}>) {
  return (
    <div className="sd3-act-axis">
      <span>{span.first}</span>
      <span className="sd3-act-span" title={SESSION_TIMELINE_AXIS_SPAN_TITLE}>
        {SESSION_TIMELINE_AXIS_SPAN_PREFIX} {axisDurationLabel}
      </span>
      <span className="justify-self-end">{span.last}</span>
    </div>
  );
}

export type ActivityMarker = {
  kind: "commit" | "fail" | "frust" | "limit" | "pr" | "prompt";
  label: string;
  t: string;
  tl?: number;
  x: number;
  atMs?: number;
  illustrative?: boolean;
};

export function getSessionSpan(axis: SessionTimelineWindowState): SessionSpan {
  return formatAxisSpan(
    resolveAxisInstant(axis.start),
    resolveAxisInstant(axis.end)
  );
}

function resolveAxisInstant(
  ...candidates: (Date | string | null | undefined)[]
): Date | null {
  for (const candidate of candidates) {
    const parsed = ensureDate(candidate);
    if (parsed && Number.isFinite(parsed.getTime())) {
      return parsed;
    }
  }
  return null;
}

const AXIS_SECONDS_PRECISION_THRESHOLD_MS = 3_600_000;

function formatAxisTick(
  instant: Date,
  qualifyDate: boolean,
  includeSeconds: boolean
): string {
  if (qualifyDate) {
    return formatMonthDayTime(instant, { includeSeconds });
  }
  return formatTime(instant, { includeSeconds });
}

function formatAxisSpan(first: Date | null, last: Date | null): SessionSpan {
  if (first === null || last === null) {
    return { first: "", last: "" };
  }
  const includeSeconds =
    Math.abs(last.getTime() - first.getTime()) <
    AXIS_SECONDS_PRECISION_THRESHOLD_MS;
  const spansDays = !isSameDay(first, last);
  return {
    first: formatAxisTick(first, spansDays, includeSeconds),
    last: formatAxisTick(last, spansDays, includeSeconds),
  };
}
