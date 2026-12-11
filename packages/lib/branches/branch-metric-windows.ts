import {
  BranchLastActiveClassification,
  classifyBranchLastActive,
} from "@repo/api/src/types/branch-list-cohort";
import {
  BranchMetricAvailability,
  type BranchMetricComparison,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricPeriod,
  type BranchMetricResult,
  type BranchMetricWindow,
} from "@repo/api/src/types/branch-metrics";
import { pctDelta } from "@repo/loops-api/insights";

const DAY_MS = 24 * 60 * 60 * 1000;

export type AdjacentBranchMetricWindows = {
  period: BranchMetricPeriod;
  label: BranchMetricComparisonLabel;
  current: BranchMetricWindow;
  prior: BranchMetricWindow | null;
  requested?: BranchMetricWindow;
};

export function buildAdjacentBranchMetricWindows(
  period: BranchMetricPeriod,
  end: Date,
  now?: Date,
  currentStartAt?: Date
): AdjacentBranchMetricWindows {
  const endMs = validEpoch(end);
  if (period === BranchMetricPeriod.All) {
    return {
      period,
      label: BranchMetricComparisonLabel.AllTime,
      current: { startAt: null, endAt: new Date(endMs).toISOString() },
      prior: null,
    };
  }
  const durationMs = periodDays(period) * DAY_MS;
  const currentStartMs =
    currentStartAt === undefined
      ? endMs - durationMs
      : validEpoch(currentStartAt);
  return {
    period,
    label: comparisonLabel(period),
    current: {
      startAt: new Date(currentStartMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
    },
    prior: buildElapsedMatchedPriorWindow(currentStartMs, endMs, now),
  };
}

export function isTimestampInBranchMetricWindow(
  timestamp: string | Date | null | undefined,
  window: BranchMetricWindow
): boolean {
  if (timestamp == null) {
    return false;
  }
  const valueMs =
    timestamp instanceof Date ? timestamp.getTime() : parseInstantMs(timestamp);
  const { startMs, endMs } = windowBoundsMs(window);
  if (
    Number.isNaN(valueMs) ||
    Number.isNaN(endMs) ||
    (startMs !== null && Number.isNaN(startMs))
  ) {
    return false;
  }
  return valueMs < endMs && (startMs === null || valueMs >= startMs);
}

export function branchMetricWindowOverlapsInterval(
  startAt: string | Date | null | undefined,
  endAt: string | Date | null | undefined,
  window: BranchMetricWindow
): boolean {
  const intervalStartMs = instantMs(startAt);
  const intervalEndMs = instantMs(endAt);
  const { startMs, endMs } = windowBoundsMs(window);
  if (
    intervalStartMs === null ||
    intervalEndMs === null ||
    Number.isNaN(endMs) ||
    (startMs !== null && Number.isNaN(startMs))
  ) {
    return true;
  }
  return (
    intervalStartMs < endMs && (startMs === null || intervalEndMs > startMs)
  );
}

function instantMs(value: string | Date | null | undefined): number | null {
  if (value == null) {
    return null;
  }
  const valueMs =
    value instanceof Date ? value.getTime() : parseInstantMs(value);
  return Number.isNaN(valueMs) ? null : valueMs;
}

type BranchMetricWindowBoundsMs = { startMs: number | null; endMs: number };

const windowBoundsCache = new WeakMap<
  BranchMetricWindow,
  BranchMetricWindowBoundsMs
>();

function windowBoundsMs(
  window: BranchMetricWindow
): BranchMetricWindowBoundsMs {
  const cached = windowBoundsCache.get(window);
  if (cached) {
    return cached;
  }
  const bounds: BranchMetricWindowBoundsMs = {
    startMs: window.startAt === null ? null : parseInstantMs(window.startAt),
    endMs: parseInstantMs(window.endAt),
  };
  windowBoundsCache.set(window, bounds);
  return bounds;
}

export function buildBranchMetricComparison(
  label: BranchMetricComparison["label"],
  priorWindow: BranchMetricWindow,
  current: BranchMetricResult<number>,
  prior: BranchMetricResult<number>
): BranchMetricComparison {
  if (!(isMeasuredBranchMetric(current) && isMeasuredBranchMetric(prior))) {
    return {
      label,
      priorWindow,
      deltaPct: { state: absentComparisonState(current, prior), value: null },
    };
  }
  const value = pctDelta(current.value, prior.value);
  if (value === null) {
    return {
      label,
      priorWindow,
      deltaPct: { state: BranchMetricAvailability.NotApplicable, value: null },
    };
  }
  const disclosure = comparisonDisclosure(current, prior);
  if (disclosure === undefined) {
    return {
      label,
      priorWindow,
      deltaPct: { state: BranchMetricAvailability.Complete, value },
    };
  }
  return {
    label,
    priorWindow,
    deltaPct: { state: BranchMetricAvailability.Partial, value, disclosure },
  };
}

function validEpoch(end: Date): number {
  const epoch = end.getTime();
  if (!Number.isFinite(epoch)) {
    throw new TypeError("Branch metric window requires a valid end instant");
  }
  return epoch;
}

function buildElapsedMatchedPriorWindow(
  currentStartMs: number,
  currentEndMs: number,
  now: Date | undefined
): BranchMetricWindow | null {
  const nowMs = now === undefined ? currentEndMs : now.getTime();
  const elapsedEndMs = Number.isFinite(nowMs)
    ? Math.min(currentEndMs, nowMs)
    : currentEndMs;
  const elapsedMs = elapsedEndMs - currentStartMs;
  if (elapsedMs <= 0) {
    return null;
  }
  const priorStartMs = currentStartMs - (currentEndMs - currentStartMs);
  return {
    startAt: new Date(priorStartMs).toISOString(),
    endAt: new Date(priorStartMs + elapsedMs).toISOString(),
  };
}

function periodDays(
  period: Exclude<BranchMetricPeriod, typeof BranchMetricPeriod.All>
): number {
  switch (period) {
    case BranchMetricPeriod.SevenDays:
      return 7;
    case BranchMetricPeriod.ThirtyDays:
      return 30;
    case BranchMetricPeriod.SixtyDays:
      return 60;
    case BranchMetricPeriod.NinetyDays:
      return 90;
    default:
      return assertNever(period);
  }
}

function comparisonLabel(
  period: Exclude<BranchMetricPeriod, typeof BranchMetricPeriod.All>
): Exclude<
  BranchMetricComparisonLabel,
  typeof BranchMetricComparisonLabel.AllTime
> {
  switch (period) {
    case BranchMetricPeriod.SevenDays:
      return BranchMetricComparisonLabel.WeekOverWeek;
    case BranchMetricPeriod.ThirtyDays:
      return BranchMetricComparisonLabel.MonthOverMonth;
    case BranchMetricPeriod.SixtyDays:
      return BranchMetricComparisonLabel.PriorSixtyDays;
    case BranchMetricPeriod.NinetyDays:
      return BranchMetricComparisonLabel.QuarterOverQuarter;
    default:
      return assertNever(period);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported Branch metric period: ${String(value)}`);
}

export function branchIsInMetricCohortWindow(
  lastActivityAt: string | null | undefined,
  window: BranchMetricWindow,
  evaluationNow: string | null | undefined
): boolean {
  if (window.startAt === null) {
    return true;
  }
  return (
    classifyBranchLastActive(
      { legacy: lastActivityAt ?? null },
      {
        evaluationNow: evaluationNow ?? "",
        startDate: window.startAt,
        endDate: window.endAt,
      }
    ) !== BranchLastActiveClassification.KnownOutOfWindow
  );
}

const INSTANT_CACHE_MAX_ENTRIES = 50_000;
const instantMsCache = new Map<string, number>();

export function parseInstantMs(value: string): number {
  const cached = instantMsCache.get(value);
  if (cached !== undefined) {
    return cached;
  }
  const parsed = Date.parse(value);
  if (instantMsCache.size >= INSTANT_CACHE_MAX_ENTRIES) {
    instantMsCache.clear();
  }
  instantMsCache.set(value, parsed);
  return parsed;
}

type MeasuredBranchMetricResult = Extract<
  BranchMetricResult<number>,
  { value: number }
>;

function isMeasuredBranchMetric(
  result: BranchMetricResult<number>
): result is MeasuredBranchMetricResult {
  return (
    result.state === BranchMetricAvailability.Complete ||
    result.state === BranchMetricAvailability.Partial
  );
}

function absentComparisonState(
  current: BranchMetricResult<number>,
  prior: BranchMetricResult<number>
):
  | typeof BranchMetricAvailability.Unavailable
  | typeof BranchMetricAvailability.NotApplicable {
  return current.state === BranchMetricAvailability.Unavailable ||
    prior.state === BranchMetricAvailability.Unavailable
    ? BranchMetricAvailability.Unavailable
    : BranchMetricAvailability.NotApplicable;
}

function comparisonDisclosure(
  current: MeasuredBranchMetricResult,
  prior: MeasuredBranchMetricResult
): BranchMetricDisclosure | undefined {
  if (current.state === BranchMetricAvailability.Partial) {
    if (
      prior.state === BranchMetricAvailability.Partial &&
      prior.disclosure !== current.disclosure
    ) {
      return BranchMetricDisclosure.DefaultIncomplete;
    }
    return current.disclosure;
  }
  return prior.state === BranchMetricAvailability.Partial
    ? prior.disclosure
    : undefined;
}

export function locEvidenceAffectsWindow(
  occurredAt: string | null,
  window: BranchMetricWindow
): boolean {
  if (!timestampIsTrustworthy(occurredAt)) {
    return true;
  }
  return isTimestampInBranchMetricWindow(occurredAt, window);
}

export function timestampIsTrustworthy(occurredAt: string | null): boolean {
  return occurredAt !== null && !Number.isNaN(parseInstantMs(occurredAt));
}
