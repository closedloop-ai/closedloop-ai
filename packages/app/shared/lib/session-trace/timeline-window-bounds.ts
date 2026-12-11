import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { resolveSessionTimelineAxisEnd } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { projectActivitySegments } from "./activity-segments-projection";

export type SessionTimelineWindow = {
  readonly startMs: number;
  readonly endMs: number;
};

export function resolveSessionTimelineWindow(
  session: SessionTimelineWindowSource
): SessionTimelineWindow | null {
  const plotted = collectPlottedActivityBounds(session);
  const startMs = plotted?.minMs ?? getDateMs(session.startedAt);
  const lifecycleEndMs = getDateMs(
    resolveSessionTimelineAxisEnd(
      session.endedAt,
      session.lastActivityAt,
      session.updatedAt
    )
  );
  const observedEndMs = getDateMs(
    resolveSessionTimelineAxisEnd(session.endedAt, session.lastActivityAt)
  );
  const endMs = resolveWindowEndMs(session, plotted?.maxMs, {
    lifecycleEndMs,
    observedEndMs,
  });
  return buildWindow(startMs, endMs);
}

export type SessionTimelineWindowSource = {
  readonly activitySegmentRows?: AgentSessionDetail["activitySegmentRows"];
  readonly endedAt?: Date | string | null;
  readonly eventsTruncated?: true;
  readonly lastActivityAt?: Date | string | null;
  readonly startedAt?: Date | string | null;
  readonly turnItems?: readonly TurnItem[] | null;
  readonly updatedAt?: Date | string | null;
};

function buildWindow(
  startMs: number,
  endMs: number
): SessionTimelineWindow | null {
  if (
    !(Number.isFinite(startMs) && Number.isFinite(endMs)) ||
    endMs < startMs
  ) {
    return null;
  }
  return { startMs, endMs };
}

function collectPlottedActivityBounds(
  session: SessionTimelineWindowSource
): { minMs: number; maxMs: number } | null {
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;
  let seen = false;
  const consider = (ms: number): void => {
    if (!Number.isFinite(ms)) {
      return;
    }
    seen = true;
    minMs = Math.min(minMs, ms);
    maxMs = Math.max(maxMs, ms);
  };
  for (const item of session.turnItems ?? []) {
    if (hasTimedTraceRow(item)) {
      consider(getTurnItemMs(item));
    }
  }
  const phaseSpan = getPhaseTilingSpan(session);
  if (phaseSpan) {
    consider(phaseSpan.startMs);
    consider(phaseSpan.endMs);
  }
  if (!seen) {
    return null;
  }
  return { minMs, maxMs };
}

export function getTimedRowBounds(
  timedRows: readonly (TurnItem & { _row: number; t: string })[]
): { minMs: number; maxMs: number } {
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;
  for (const row of timedRows) {
    const ms = getTurnItemMs(row);
    minMs = Math.min(minMs, ms);
    maxMs = Math.max(maxMs, ms);
  }
  return { minMs, maxMs };
}

function getPhaseTilingSpan(
  session: SessionTimelineWindowSource
): { endMs: number; startMs: number } | null {
  const phases = projectActivitySegments(session.activitySegmentRows);
  if (phases.spanStartMs === null || phases.spanEndMs === null) {
    return null;
  }
  return { endMs: phases.spanEndMs, startMs: phases.spanStartMs };
}

function resolveWindowEndMs(
  session: SessionTimelineWindowSource,
  plottedMaxMs: number | undefined,
  ends: { lifecycleEndMs: number; observedEndMs: number }
): number {
  if (plottedMaxMs == null) {
    return ends.lifecycleEndMs;
  }
  if (session.eventsTruncated && Number.isFinite(ends.observedEndMs)) {
    return Math.max(plottedMaxMs, ends.observedEndMs);
  }
  return plottedMaxMs;
}

export function getDateMs(value: unknown): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value !== "string") {
    return Number.NaN;
  }
  return Date.parse(value);
}

export function hasTraceRow(
  item: TurnItem
): item is TurnItem & { _row: number; t: string } {
  return "_row" in item && "t" in item;
}

export function hasTimedTraceRow(item: TurnItem): item is TurnItem & {
  _row: number;
  t: string;
} {
  return hasTraceRow(item) && Number.isFinite(getTurnItemMs(item));
}

export function getTurnItemMs(item: TurnItem): number {
  if ("tMs" in item && typeof item.tMs === "number") {
    return item.tMs;
  }
  if (!("t" in item) || typeof item.t !== "string") {
    return Number.NaN;
  }
  const parsed = Date.parse(item.t);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
