import type { BranchSession } from "@repo/api/src/types/branch";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { ActorTurnSide } from "@repo/app/shared/lib/actor-color-domain";
import {
  resolveTimelineColumnIndex,
  type TimelineScale as TimelineScaleType,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import type { TimelineScaleGeometry } from "@repo/app/shared/lib/timeline-scale";
import { computeBurstSpans } from "./burst-spans";
import type { TimelineActorColorDomain } from "./timeline-actor-domain";
import {
  type ColumnTimelineBucket,
  MAX_TIMELINE_SPAN_MS,
  OWNER_UNATTRIBUTED_KEY,
  type TimelineBucket,
  TimelineGrouping,
  type TimelineSessionGroupBy,
  type TimelineSessionIdentity,
} from "./timeline-model";
import { phaseAllocationsForWindow } from "./timeline-phase-allocation";

export type ActiveSpan = {
  start: number;
  end: number;
  rawEnd: number;
};

type SessionContribution = {
  cache: number;
  cost: number;
  costUnavailable: boolean;
  input: number;
  output: number;
};

export function resolveOwner(session: BranchSession): {
  key: string;
  label: string | null;
} {
  const name = session.ownerUserName;
  const label = name == null || name === "" ? null : name;
  return {
    key:
      session.ownerUserId?.trim() ||
      (label ? `legacy:${label.toLocaleLowerCase()}` : OWNER_UNATTRIBUTED_KEY),
    label,
  };
}

export function resolveActiveSpans(
  session: BranchSession,
  items: MergedTraceItem[]
): ActiveSpan[] {
  const spans: ActiveSpan[] = [];
  for (const burst of computeBurstSpans({
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    items,
  })) {
    const start = Date.parse(burst.startT);
    const rawEnd = Date.parse(burst.endT);
    if (Number.isNaN(start) || Number.isNaN(rawEnd) || rawEnd <= start) {
      continue;
    }
    spans.push({
      start,
      end: Math.min(rawEnd, start + MAX_TIMELINE_SPAN_MS),
      rawEnd,
    });
  }
  return spans;
}

export function accumulateSession({
  acc,
  cost,
  costUnavailable,
  domain,
  geometry,
  grouping,
  owner,
  scale,
  session,
  sessionGroupBy,
  spans,
  totalColumns,
}: {
  acc: ColumnTimelineBucket;
  cost: number;
  costUnavailable: boolean;
  domain: TimelineActorColorDomain;
  geometry: TimelineScaleGeometry;
  grouping: TimelineGrouping;
  owner: { key: string; label: string | null };
  scale: TimelineScaleType;
  session: BranchSession;
  sessionGroupBy?: TimelineSessionGroupBy;
  spans: readonly ActiveSpan[];
  totalColumns: number;
}): { maxColumn: number; truncated: boolean } {
  const input = session.inputTokens;
  const output = session.outputTokens;
  const cache = session.cacheReadTokens + session.cacheWriteTokens;
  const totalActive = Math.max(
    1,
    spans.reduce((sum, span) => sum + (span.rawEnd - span.start), 0)
  );
  const columnStartMs = (columnIndex: number) =>
    timelineColumnStartMs({ columnIndex, originMs: geometry.originMs, scale });

  let maxColumn = Number.NEGATIVE_INFINITY;
  for (const span of spans) {
    const firstColumn = resolveTimelineColumnIndex({
      instantMs: span.start,
      originMs: geometry.originMs,
      scale,
    });
    maxColumn = Math.max(
      maxColumn,
      resolveTimelineColumnIndex({
        instantMs: span.end - 1,
        originMs: geometry.originMs,
        scale,
      })
    );
    for (let column = firstColumn; column < totalColumns; column += 1) {
      const startMs = columnStartMs(column);
      if (startMs >= span.end) {
        break;
      }
      const endMs = columnStartMs(column + 1);
      const overlap = Math.min(span.end, endMs) - Math.max(span.start, startMs);
      if (overlap <= 0) {
        continue;
      }
      const fraction = overlap / totalActive;
      const buckets = acc.get(column) ?? new Map<string, TimelineBucket>();
      addTimelineContribution({
        buckets,
        contribution: {
          cost: cost * fraction,
          input: input * fraction,
          output: output * fraction,
          cache: cache * fraction,
          costUnavailable,
        },
        domain,
        grouping,
        owner,
        session,
        sessionGroupBy,
        windowEnd: Math.min(span.end, endMs),
        windowStart: Math.max(span.start, startMs),
      });
      acc.set(column, buckets);
    }
  }
  return {
    maxColumn,
    truncated: spans.some((span) => span.rawEnd > span.end),
  };
}

export function isSessionCostUnavailable(
  session: BranchSession,
  branchCostUnavailable: boolean
): boolean {
  return (
    session.evenSplitCostUsd == null &&
    (branchCostUnavailable || session.estimatedCostUsd == null)
  );
}

export function toTimelineSessionIdentity(
  session: BranchSession
): TimelineSessionIdentity {
  return {
    name: session.name,
    navigableRef: session.navigableRef,
    sessionId: session.sessionId,
    slug: session.slug,
  };
}

function addTimelineContribution({
  buckets,
  contribution,
  domain,
  grouping,
  owner,
  session,
  sessionGroupBy,
  windowEnd,
  windowStart,
}: {
  buckets: Map<string, TimelineBucket>;
  contribution: SessionContribution;
  domain: TimelineActorColorDomain;
  grouping: TimelineGrouping;
  owner: { key: string; label: string | null };
  session: BranchSession;
  sessionGroupBy?: TimelineSessionGroupBy;
  windowEnd: number;
  windowStart: number;
}): void {
  const sessionGroup =
    grouping === TimelineGrouping.SessionGroup
      ? sessionGroupBy?.groupFor(session.sessionId)
      : null;
  if (sessionGroup) {
    mergeContribution(
      buckets,
      sessionGroup.key,
      {
        color: sessionGroup.color,
        label: sessionGroup.label,
        owner: null,
        sortRank: sessionGroup.sortRank,
      },
      contribution
    );
    return;
  }
  if (grouping === TimelineGrouping.ActivityPhase) {
    for (const allocation of phaseAllocationsForWindow(
      session.activitySegments,
      windowStart,
      windowEnd
    )) {
      const phaseContribution = {
        cache: contribution.cache * allocation.cacheWeight,
        cost: contribution.cost * allocation.costWeight,
        costUnavailable: contribution.costUnavailable,
        input: contribution.input * allocation.inputWeight,
        output: contribution.output * allocation.outputWeight,
      };
      if (
        hasPositiveContribution(contribution) &&
        !hasPositiveContribution(phaseContribution) &&
        !phaseContribution.costUnavailable
      ) {
        continue;
      }
      mergeContribution(buckets, allocation.key, allocation, phaseContribution);
    }
    return;
  }

  const label = domain.labelFor(owner.label);
  mergeContribution(
    buckets,
    owner.key,
    {
      color: domain.colorForTurn(owner.label, ActorTurnSide.Human, owner.key),
      label,
      owner: owner.label,
      sortRank: 0,
    },
    contribution
  );
}

function mergeContribution(
  buckets: Map<string, TimelineBucket>,
  key: string,
  descriptor: {
    color: string;
    label: string;
    owner?: string | null;
    sortRank: number;
  },
  contribution: SessionContribution
): void {
  const cur = buckets.get(key) ?? {
    cache: 0,
    color: descriptor.color,
    cost: 0,
    costUnavailable: false,
    hasKnownCost: false,
    input: 0,
    label: descriptor.label,
    owner: descriptor.owner ?? null,
    output: 0,
    sortRank: descriptor.sortRank,
  };
  cur.cost += contribution.cost;
  cur.input += contribution.input;
  cur.output += contribution.output;
  cur.cache += contribution.cache;
  cur.costUnavailable ||= contribution.costUnavailable;
  cur.hasKnownCost ||= !contribution.costUnavailable;
  buckets.set(key, cur);
}

function hasPositiveContribution(contribution: SessionContribution): boolean {
  return (
    contribution.cache > 0 ||
    contribution.cost > 0 ||
    contribution.input > 0 ||
    contribution.output > 0
  );
}

export function resolveSessionTimelineColor({
  domain,
  grouping,
  session,
  sessionGroupBy,
}: {
  domain: TimelineActorColorDomain;
  grouping: TimelineGrouping;
  session: BranchSession;
  sessionGroupBy?: TimelineSessionGroupBy;
}): string | null {
  const sessionGroup =
    grouping === TimelineGrouping.SessionGroup
      ? sessionGroupBy?.groupFor(session.sessionId)
      : null;
  if (sessionGroup) {
    return sessionGroup.color;
  }
  if (grouping === TimelineGrouping.ActivityPhase) {
    return null;
  }
  const owner = resolveOwner(session);
  return domain.colorForTurn(owner.label, ActorTurnSide.Human, owner.key);
}

export function softTimelineColor(color: string): string {
  const token = TIMELINE_COLOR_TOKEN_RE.exec(color)?.[1];
  if (token) {
    return `var(${token}-soft, color-mix(in oklab, var(${token}) 18%, var(--card)))`;
  }
  return `color-mix(in oklab, ${color} 35%, var(--card))`;
}

const TIMELINE_COLOR_TOKEN_RE = /^var\((--[a-z0-9-]+)\)$/;
