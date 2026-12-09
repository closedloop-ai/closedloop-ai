import type {
  AgentSessionDetail,
  SessionThrottle,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { clampPercent } from "@repo/api/src/utils/math";
import {
  createMarkerRowIndex,
  type MarkerRowIndex,
  normalizePersistedMarkerRow,
  resolveExplicitTraceRow,
  resolveLimitTraceRow,
  resolvePersistedMarkerPercent,
} from "@repo/app/agents/lib/marker-trace-row";
import { formatMarkerTime } from "@repo/app/agents/lib/session-marker-time";
import { getEventMarkerKind } from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import {
  getLimitDotPercent,
  getWindowPercent,
} from "@repo/app/shared/lib/session-trace/timeline-geometry";
import {
  getDateMs,
  hasTraceRow,
  type SessionTimelineWindow,
} from "@repo/app/shared/lib/session-trace/timeline-window-bounds";
import { isSessionTerminatingLabel } from "@repo/lib/session-trace/derivation";
import {
  formatThrottleDuration,
  formatThrottleSourceLimitLabel,
  getSessionEventLimitLabel,
  getTurnEventLimitLabel,
  getTurnItemTimestamp,
} from "./session-limit-label-format";

export function buildActivityMarkers(
  session: AgentSessionDetail,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  if (session.markers && session.markers.length > 0) {
    const index = createMarkerRowIndex(session);
    return session.markers.map((marker) => ({
      ...marker,
      label: marker.label,

      x: resolvePersistedMarkerPercent(index, marker, window),

      t: formatMarkerTime(marker.t),

      tl: normalizePersistedMarkerRow(index, marker.tl, marker.t, marker.x),
    }));
  }

  const items = session.turnItems ?? [];
  return items
    .map((item, index) => buildTurnMarker(item, index, items.length))
    .filter((marker): marker is ActivityMarker => marker !== null);
}

export function buildLimitDotEvents(
  session: AgentSessionDetail,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  const index = createMarkerRowIndex(session);
  const explicitThrottles = buildExplicitThrottleLimitDots(index, window);
  if (explicitThrottles.length > 0) {
    return dedupeLimitDotEvents(explicitThrottles);
  }

  return dedupeLimitDotEvents([
    ...buildThrottleSourceLimitDots(index, window),
    ...buildSessionEventLimitDots(index, window),
    ...buildTurnItemLimitDots(index, window),
  ]);
}

function buildExplicitThrottleLimitDots(
  index: MarkerRowIndex,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  const { session } = index;
  return (session.throttles ?? []).map((throttle) => {
    const x =
      getWindowPercent(window, throttle.t0) ?? clampPercent(throttle.x0);
    return withLimitDotInstant(
      {
        kind: "limit",
        label: formatThrottleLimitLabel(throttle),
        t: formatMarkerTime(throttle.t0),
        tl: resolveLimitTraceRow(index, throttle.t0, throttle.tl, x),
        x,
      },
      window,
      throttle.t0
    );
  });
}

function buildThrottleSourceLimitDots(
  index: MarkerRowIndex,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  const { session } = index;
  return (session.throttleSources ?? []).map((source, position) => {
    const x = getLimitDotPercent(window, session, source.observedAt, position);
    return withLimitDotInstant(
      {
        kind: "limit",
        label: formatThrottleSourceLimitLabel(source),
        t: formatMarkerTime(source.observedAt),
        tl: resolveLimitTraceRow(index, source.observedAt, position, x),
        x,
      },
      window,
      source.observedAt
    );
  });
}

function buildSessionEventLimitDots(
  index: MarkerRowIndex,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  const { session } = index;
  return session.events.flatMap((event, position) => {
    const label = getSessionEventLimitLabel(event);
    if (!label) {
      return [];
    }
    const x = getLimitDotPercent(window, session, event.createdAt, position);
    return [
      withLimitDotInstant(
        {
          kind: "limit",
          label,
          t: formatMarkerTime(event.createdAt),
          tl: resolveLimitTraceRow(index, event.createdAt, position, x),
          x,
        },
        window,
        event.createdAt
      ),
    ];
  });
}

function buildTurnItemLimitDots(
  index: MarkerRowIndex,
  window: SessionTimelineWindow | null
): ActivityMarker[] {
  const { session } = index;
  return (session.turnItems ?? []).flatMap((item, position) => {
    const label = getTurnEventLimitLabel(item);
    const timestamp = getTurnItemTimestamp(item);
    if (!(label && timestamp)) {
      return [];
    }
    const fallbackRow = hasTraceRow(item) ? item._row : position;
    const x = getLimitDotPercent(window, session, timestamp, fallbackRow);
    return [
      withLimitDotInstant(
        {
          kind: "limit",
          label,
          t: formatMarkerTime(timestamp),
          tl: resolveExplicitTraceRow(
            hasTraceRow(item) ? item._row : null,
            index,
            timestamp,
            fallbackRow,
            x
          ),
          x,
        },
        window,
        timestamp
      ),
    ];
  });
}

function dedupeLimitDotEvents(events: ActivityMarker[]): ActivityMarker[] {
  const seen = new Set<string>();
  const deduped: ActivityMarker[] = [];
  for (const event of events) {
    const key = `${event.tl}:${event.t}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(event);
  }
  return deduped;
}

export function buildTurnMarker(
  item: TurnItem,
  index: number,
  total: number
): ActivityMarker | null {
  const marker = buildOrdinalTurnMarker(item, index, total);
  if (marker === null) {
    return null;
  }

  const atMs = "t" in item ? getDateMs(item.t) : Number.NaN;
  return Number.isFinite(atMs) ? { ...marker, atMs } : marker;
}

function buildOrdinalTurnMarker(
  item: TurnItem,
  index: number,
  total: number
): ActivityMarker | null {
  const x = total <= 1 ? 0 : (index / (total - 1)) * 100;
  switch (item.type) {
    case "prompt":
      if (isSessionTerminatingLabel(item.text)) {
        return null;
      }
      return {
        kind: "prompt",
        x,
        t: formatMarkerTime(item.t),
        label: item.text,
        tl: item._row,
      };
    case "tools":
      return item.hasFail
        ? {
            kind: "fail",
            x,
            t: formatMarkerTime(item.t),
            label: item.summary,
            tl: item._row,
          }
        : null;
    case "event":
      if (getTurnEventLimitLabel(item)) {
        return null;
      }
      return {
        kind: getEventMarkerKind(item.dot),
        x,
        t: formatMarkerTime(item.t),
        label: item.tag ?? item.text,
        tl: item._row,
      };
    case "subagent": {
      const statusLower = item.status.toLowerCase();
      return statusLower.includes("fail") || statusLower.includes("error")
        ? {
            kind: "fail",
            x,
            t: formatMarkerTime(item.t),
            label: item.sub,
            tl: item._row,
          }
        : null;
    }
    case "say":
      return null;
    case "idle":
    case "sessionstart":
    case "end":
      return null;
    default:
      return assertNeverTurnItem(item);
  }
}

function formatThrottleLimitLabel(throttle: SessionThrottle): string {
  const duration = formatThrottleDuration(throttle.durMin);
  if (duration) {
    return `Throttled for ${duration}; resumed ${formatMarkerTime(throttle.t1)}`;
  }
  return `Throttled; resumed ${formatMarkerTime(throttle.t1)}`;
}

function assertNeverTurnItem(item: never): null {
  return item;
}

function withLimitDotInstant(
  marker: ActivityMarker,
  window: SessionTimelineWindow | null,
  timestamp: unknown
): ActivityMarker {
  const atMs = getDateMs(timestamp);
  if (!(window && atMs >= window.startMs && atMs <= window.endMs)) {
    return marker;
  }
  return { ...marker, atMs };
}
