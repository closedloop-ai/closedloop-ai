import { pctDelta } from "@closedloop-ai/loops-api/insights";
import {
  stableUtcDayEnd,
  stableUtcDayStart,
  stableUtcDayWindow,
  stableUtcPriorWindow,
  stableUtcWindowElapsedEnd,
} from "@closedloop-ai/loops-api/stable-utc-window";
import {
  type InsightsPeriod,
  InsightsPeriod as InsightsPeriodValues,
} from "@repo/api/src/types/insights";
import { withDb } from "@repo/database";
import {
  artifactScope,
  type InsightsScopeContext,
  sessionScope,
} from "./scope";

const TREND_LOOKBACK_DAYS = 90;

type PeriodRange = {
  start: Date;
  end: Date;
  elapsedEnd: Date;
  priorStart: Date | null;
  priorEnd: Date;
  trendStart: Date;
  sessionsWindow: SessionsWindow;
};

export async function earliestRecord(
  ctx: InsightsScopeContext
): Promise<Date | null> {
  const [session, pr] = await Promise.all([
    withDb((db) =>
      db.sessionDetail.aggregate({
        _min: { sessionStartedAt: true },
        where: { ...sessionScope(ctx) },
      })
    ),
    withDb((db) =>
      db.pullRequestDetail.aggregate({
        _min: { mergedAt: true },
        where: { branchArtifact: artifactScope(ctx) },
      })
    ),
  ]);
  return minDate(session._min.sessionStartedAt, pr._min.mergedAt);
}

export function resolvePeriodRange(
  period: InsightsPeriod,
  now: Date
): PeriodRange {
  const end = stableUtcDayEnd(now);
  const elapsedEnd = stableUtcWindowElapsedEnd(end, now);
  if (period === InsightsPeriodValues.All) {
    return {
      start: new Date(0),
      end,
      elapsedEnd,
      priorStart: null,
      priorEnd: new Date(0),
      trendStart: stableUtcDayStart(now, -TREND_LOOKBACK_DAYS + 1),
      sessionsWindow: {},
    };
  }
  const { start } = stableUtcDayWindow(Number(period), now);
  const prior = stableUtcPriorWindow(start, end, elapsedEnd);
  return {
    start,
    end,
    elapsedEnd,
    priorStart: prior?.start ?? null,
    priorEnd: prior?.end ?? start,
    trendStart: start,
    sessionsWindow: { start, end },
  };
}

export function minDate(...dates: (Date | null | undefined)[]): Date | null {
  let earliest: Date | null = null;
  for (const date of dates) {
    if (date && (earliest === null || date < earliest)) {
      earliest = date;
    }
  }
  return earliest;
}

export function reportDeltaFor(
  range: PeriodRange,
  earliest: Date | null
): (current: number, prior: number) => number | null {
  const hasFullPriorPeriod =
    range.priorStart !== null &&
    earliest !== null &&
    earliest <= range.priorStart;
  return (current, prior) =>
    hasFullPriorPeriod ? pctDelta(current, prior) : null;
}

export type SessionsWindow = { start?: Date; end?: Date };
