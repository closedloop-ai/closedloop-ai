"use client";

import type { BranchPageDetail } from "@repo/api/src/types/branch";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ActorTurnSide } from "@repo/app/shared/lib/actor-color-domain";
import { BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";
import { computeBurstSpans } from "@repo/app/shared/lib/sessions-timeline/burst-spans";
import { formatCompactDurationMs } from "@repo/app/shared/lib/sessions-timeline/format-compact-duration-ms";
import {
  actorForSession,
  buildActorColorDomain,
  deriveActorsFromSessions,
  type TimelineActorColorDomain,
} from "@repo/app/shared/lib/sessions-timeline/timeline-actor-domain";
import {
  fractionOf,
  type TimeRange,
  timeRange,
} from "@repo/app/shared/lib/sessions-timeline/timeline-range";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { RotateCwIcon, ShieldCheckIcon, SparklesIcon } from "lucide-react";
import { memo, useMemo } from "react";

export type BranchPrSessionSwimlaneProps = {
  detail: BranchPageDetail;
  actorDomain?: TimelineActorColorDomain;
  range?: TimeRange | null;
  activeTimestamp?: string | null;
  onScrubTimestamp?: (t: string) => void;
  getSessionHref?: (sessionId: string) => string;
  isLoading?: boolean;
  className?: string;
};

type LaneBurst = {
  startT: string;
  endT: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  isResumption: boolean;
};

type SwimlaneLane = {
  sessionId: string;
  label: string;
  sub: string;
  color: string;
  isCi: boolean;
  isResumed: boolean;
  bursts: LaneBurst[];
  activeMs: number;
};

function buildLanes(
  detail: BranchPageDetail,
  domain: TimelineActorColorDomain
): { lanes: SwimlaneLane[]; axis: TimeRange | null } {
  const actorBySession = new Map<string, string | null>();
  const startActorBySession = new Map<
    string,
    { ci: boolean; isResumed: boolean }
  >();
  const itemsBySession = new Map<string, MergedTraceItem[]>();
  for (const item of detail.mergedTrace) {
    const list = itemsBySession.get(item.sessionId) ?? [];
    list.push(item);
    itemsBySession.set(item.sessionId, list);
    if (item.type === "sessionstart") {
      actorBySession.set(item.sessionId, item.actor.name);
      startActorBySession.set(item.sessionId, {
        ci: item.actor.ci === true,
        isResumed: item.actor.isResumed === true,
      });
    }
  }

  const sessions = [...detail.sessions].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
  );
  const lanes = sessions.map((session): SwimlaneLane => {
    const meta = startActorBySession.get(session.sessionId);
    const actor = actorForSession(session, actorBySession);
    const bursts: LaneBurst[] = computeBurstSpans({
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      items: itemsBySession.get(session.sessionId) ?? [],
    }).map((burst) => {
      const startMs = Date.parse(burst.startT);
      const endMs = Date.parse(burst.endT);
      return {
        startT: burst.startT,
        endT: burst.endT,
        startMs,
        endMs,
        durationMs: Math.max(0, endMs - startMs),
        isResumption: burst.isResumption,
      };
    });
    return {
      sessionId: session.sessionId,
      label: domain.labelFor(actor),
      sub: session.name ?? session.slug ?? session.harness,
      color: domain.colorForTurn(actor, ActorTurnSide.Agent),
      isCi: session.harness === "ci" || meta?.ci === true,
      isResumed:
        meta?.isResumed === true || bursts.some((burst) => burst.isResumption),
      bursts,
      activeMs: bursts.reduce((sum, burst) => sum + burst.durationMs, 0),
    };
  });

  const starts: string[] = [];
  const ends: (string | null)[] = [];
  for (const session of sessions) {
    starts.push(session.startedAt);
    ends.push(session.endedAt);
  }
  for (const lane of lanes) {
    for (const burst of lane.bursts) {
      starts.push(burst.startT);
      ends.push(burst.endT);
    }
  }
  return { lanes, axis: timeRange(starts, ends) };
}

export const BranchPrSessionSwimlane = memo(function BranchPrSessionSwimlane({
  detail,
  actorDomain,
  range,
  activeTimestamp,
  onScrubTimestamp,
  getSessionHref,
  isLoading = false,
  className,
}: BranchPrSessionSwimlaneProps) {
  const domain = useMemo(
    () =>
      actorDomain ?? buildActorColorDomain(deriveActorsFromSessions(detail)),
    [actorDomain, detail]
  );
  const { lanes, axis: internalAxis } = useMemo(
    () => buildLanes(detail, domain),
    [detail, domain]
  );
  const axis = range ?? internalAxis;

  if (isLoading) {
    return <Skeleton className={cn("h-[120px] w-full", className)} />;
  }

  if (lanes.length === 0) {
    return (
      <EmptyState
        className={className}
        description="No sessions linked to this branch."
        icon={SparklesIcon}
        title="No sessions"
      />
    );
  }

  const activeMs = activeTimestamp ? Date.parse(activeTimestamp) : null;
  const playheadPercent =
    axis && activeMs != null && !Number.isNaN(activeMs)
      ? fractionOf(axis, activeMs) * 100
      : null;

  return (
    <section className={cn("bq-lanes", className)}>
      {lanes.map((lane) => (
        <SwimlaneRow
          axis={axis}
          key={lane.sessionId}
          lane={lane}
          onScrubTimestamp={onScrubTimestamp}
          playheadPercent={playheadPercent}
          sessionHref={getSessionHref?.(lane.sessionId) ?? null}
        />
      ))}
    </section>
  );
});

function SwimlaneRow({
  lane,
  axis,
  playheadPercent,
  onScrubTimestamp,
  sessionHref,
}: {
  lane: SwimlaneLane;
  axis: TimeRange | null;
  playheadPercent: number | null;
  onScrubTimestamp?: (t: string) => void;
  sessionHref?: string | null;
}) {
  const honest = useFeatureFlagEnabledOptional(
    BRANCH_DETAIL_METRIC_HONESTY_FEATURE_FLAG_KEY
  );
  const format = honest ? formatCompactDurationMs : formatDurationMs;
  const track = useMemo(() => {
    const first = lane.bursts[0];
    const last = lane.bursts.at(-1);
    const extent =
      axis && first && last
        ? {
            left: fractionOf(axis, first.startMs) * 100,
            right: fractionOf(axis, last.endMs) * 100,
          }
        : null;
    return (
      <>
        {extent ? (
          <span
            className="bq-lane-extent"
            style={{
              left: `${extent.left}%`,
              width: `${Math.max(0.5, extent.right - extent.left)}%`,
            }}
          />
        ) : null}
        {axis
          ? lane.bursts.map((burst) => {
              const left = fractionOf(axis, burst.startMs) * 100;
              const right = fractionOf(axis, burst.endMs) * 100;
              return (
                <button
                  aria-label={`${lane.label} active burst`}
                  className="bq-lane-seg"
                  key={burst.startT}
                  onClick={() => onScrubTimestamp?.(burst.startT)}
                  style={{
                    left: `${left}%`,
                    width: `${Math.max(0.6, right - left)}%`,
                    background: lane.color,
                  }}
                  title={`Active · ${format(burst.durationMs)}`}
                  type="button"
                />
              );
            })
          : null}
      </>
    );
  }, [lane, axis, onScrubTimestamp, format]);

  const identity = (
    <>
      <span
        className="bq-aico"
        style={{ color: lane.color, borderColor: lane.color }}
      >
        {lane.isCi ? (
          <ShieldCheckIcon aria-hidden size={11} />
        ) : (
          <SparklesIcon aria-hidden size={11} />
        )}
      </span>
      <span className="bq-lane-name">{lane.label}</span>
      {lane.sub ? <span className="bq-lane-sub">{lane.sub}</span> : null}
    </>
  );

  return (
    <div className="bq-lane">
      <div className="bq-lane-id">
        {sessionHref ? (
          <Link className="bq-lane-link hover:underline" href={sessionHref}>
            {identity}
          </Link>
        ) : (
          identity
        )}
        {lane.isCi ? <span className="bq-lane-tag">CI</span> : null}
        {lane.isResumed ? (
          <span className="bq-lane-resumed">
            <RotateCwIcon aria-hidden size={8} />
            resumed
          </span>
        ) : null}
      </div>
      <div className="bq-lane-track">
        {track}
        {playheadPercent == null ? null : (
          <span
            className="bq-lane-playhead"
            style={{ left: `${playheadPercent}%` }}
          />
        )}
      </div>
      <div className="bq-lane-meta">
        <span className="font-mono">{format(lane.activeMs)}</span>
      </div>
    </div>
  );
}
