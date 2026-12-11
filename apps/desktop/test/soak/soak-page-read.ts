import type { PageReadGrade, PageReadStats } from "./soak-types";

export const PageReadOutcome = {
  Ok: "ok",
  Empty: "empty",
  Short: "short",
  Malformed: "malformed",
} as const;
export type PageReadOutcome =
  (typeof PageReadOutcome)[keyof typeof PageReadOutcome];

type PageDataShape = {
  list?: { items?: unknown; total?: unknown } | null;
};

function isPopulationTotal(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function gradePageRead(
  result: unknown,
  expectedTotal: number | null
): PageReadGrade {
  if (!(result && typeof result === "object")) {
    return { outcome: PageReadOutcome.Malformed, itemCount: null, total: null };
  }
  const list = (result as PageDataShape).list;
  if (!(list && typeof list === "object")) {
    return { outcome: PageReadOutcome.Malformed, itemCount: null, total: null };
  }
  const { items, total } = list;
  if (!(Array.isArray(items) && isPopulationTotal(total))) {
    return { outcome: PageReadOutcome.Malformed, itemCount: null, total: null };
  }
  if (items.length === 0) {
    return { outcome: PageReadOutcome.Empty, itemCount: 0, total };
  }
  if (total < items.length) {
    return { outcome: PageReadOutcome.Malformed, itemCount: null, total: null };
  }
  if (expectedTotal !== null && total < expectedTotal) {
    return {
      outcome: PageReadOutcome.Short,
      itemCount: items.length,
      total,
    };
  }
  return { outcome: PageReadOutcome.Ok, itemCount: items.length, total };
}

export function applyPageReadGrade(
  stats: PageReadStats,
  grade: PageReadGrade,
  elapsedMs: number
): void {
  if (grade.outcome === PageReadOutcome.Ok) {
    stats.ok += 1;
    stats.latenciesMs.push(elapsedMs);
    return;
  }
  if (grade.outcome === PageReadOutcome.Empty) {
    stats.empty += 1;
    return;
  }
  if (grade.outcome === PageReadOutcome.Short) {
    stats.short += 1;
    stats.shortestTotal =
      stats.shortestTotal === null
        ? grade.total
        : Math.min(stats.shortestTotal, grade.total ?? stats.shortestTotal);
    return;
  }
  stats.errors += 1;
}

export type PageReadSample = {
  result: unknown;
  elapsedMs: number;
  timedOut: boolean;
  rendererMs: number | null;
  timeoutPhase: PageReadTimeoutPhase | null;
  dispatchMs: number | null;
};

export const PageReadTimeoutPhase = {
  PreRenderer: "preRenderer",
  InRenderer: "inRenderer",
  AboveRenderer: "aboveRenderer",
  Unknown: "unknown",
} as const;
export type PageReadTimeoutPhase =
  (typeof PageReadTimeoutPhase)[keyof typeof PageReadTimeoutPhase];

export type PageReadTimeoutPhaseCounts = Record<PageReadTimeoutPhase, number>;

export type PageReadRendererMark = {
  readId: string;
  settledAt: number | null;
  startedAt: number | null;
};

export type PageReadDeadlineInstant = {
  readId: string;
  deadlineAt: number;
};

export const PAGE_READ_DEADLINE_MS = 10_000;

export const RENDERER_MARK_PROBE_DEADLINE_MS = 2000;

export function classifyTimeoutPhase(
  mark: PageReadRendererMark | null,
  expected: PageReadDeadlineInstant
): PageReadTimeoutPhase {
  if (mark === null || mark.readId !== expected.readId) {
    return PageReadTimeoutPhase.Unknown;
  }
  if (isUsableInstant(mark.startedAt) && mark.startedAt > expected.deadlineAt) {
    return PageReadTimeoutPhase.PreRenderer;
  }
  if (mark.settledAt === null) {
    return PageReadTimeoutPhase.InRenderer;
  }
  if (!isUsableInstant(mark.settledAt)) {
    return PageReadTimeoutPhase.Unknown;
  }
  if (mark.settledAt > expected.deadlineAt) {
    return PageReadTimeoutPhase.InRenderer;
  }
  return PageReadTimeoutPhase.AboveRenderer;
}

function isUsableInstant(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0;
}

export async function establishPageReadPopulation(
  readOnce: () => Promise<PageReadSample>,
  stats: PageReadStats
): Promise<number | null> {
  let sample: PageReadSample;
  try {
    sample = await readOnce();
  } catch {
    return null;
  }
  if (sample.timedOut) {
    return null;
  }
  const grade = gradePageRead(sample.result, null);
  if (grade.outcome !== PageReadOutcome.Ok || grade.total === null) {
    return null;
  }
  stats.expectedTotal = grade.total;
  return grade.total;
}

export function recordPageReadSample(
  stats: PageReadStats,
  sample: PageReadSample
): void {
  if (sample.timedOut) {
    stats.timeouts += 1;
    stats.timeoutPhases[sample.timeoutPhase ?? PageReadTimeoutPhase.Unknown] +=
      1;
    if (sample.dispatchMs === null) {
      stats.timeoutDispatchUnmeasured += 1;
    } else {
      stats.timeoutDispatchLatenciesMs.push(sample.dispatchMs);
    }
    return;
  }
  const grade = gradePageRead(sample.result, stats.expectedTotal);
  applyPageReadGrade(stats, grade, sample.elapsedMs);
  if (grade.outcome === PageReadOutcome.Ok && sample.rendererMs !== null) {
    stats.rendererLatenciesMs.push(sample.rendererMs);
  }
  if (grade.outcome === PageReadOutcome.Ok) {
    if (sample.dispatchMs === null) {
      stats.dispatchUnmeasured += 1;
    } else {
      stats.dispatchLatenciesMs.push(sample.dispatchMs);
    }
  }
}

export type PageReadEvaluation = {
  value: unknown;
  rendererMs: number;
  rendererStartedAt: number;
};

const TIMEOUT_SENTINEL = Symbol("page-read-timeout");

export async function raceReadAgainstDeadline(deps: {
  evaluation: Promise<PageReadEvaluation>;
  readId: string;
  startedAt: number;
  now: () => number;
  sleep: (ms: number) => Promise<unknown>;
  readRendererMark: () => Promise<PageReadRendererMark | null>;
  deadlineMs?: number;
  markProbeDeadlineMs?: number;
}): Promise<PageReadSample> {
  const deadlineMs = deps.deadlineMs ?? PAGE_READ_DEADLINE_MS;
  deps.evaluation.catch(() => undefined);
  const raced = await Promise.race([
    deps.evaluation,
    deps.sleep(deadlineMs).then(() => TIMEOUT_SENTINEL),
  ]);
  const elapsedMs = deps.now() - deps.startedAt;
  if (typeof raced === "symbol") {
    const mark = await readMarkWithinBound(
      deps.readRendererMark,
      deps.sleep,
      deps.markProbeDeadlineMs ?? RENDERER_MARK_PROBE_DEADLINE_MS
    );
    const expected = {
      readId: deps.readId,
      deadlineAt: deps.startedAt + deadlineMs,
    };
    return {
      result: raced,
      elapsedMs,
      timedOut: true,
      rendererMs: null,
      dispatchMs:
        mark !== null && mark.readId === expected.readId
          ? dispatchLatency(mark.startedAt, deps.startedAt)
          : null,
      timeoutPhase: classifyTimeoutPhase(mark, expected),
    };
  }
  return {
    result: raced.value,
    elapsedMs,
    timedOut: false,
    rendererMs: raced.rendererMs,
    dispatchMs: dispatchLatency(raced.rendererStartedAt, deps.startedAt),
    timeoutPhase: null,
  };
}

function dispatchLatency(
  rendererStartedAt: number | null,
  runnerStartedAt: number
): number | null {
  if (!isUsableInstant(rendererStartedAt)) {
    return null;
  }
  const dispatchMs = rendererStartedAt - runnerStartedAt;
  return dispatchMs >= 0 ? dispatchMs : null;
}

async function readMarkWithinBound(
  readRendererMark: () => Promise<PageReadRendererMark | null>,
  sleep: (ms: number) => Promise<unknown>,
  probeDeadlineMs: number
): Promise<PageReadRendererMark | null> {
  const raced = await Promise.race([
    readRendererMark().catch(() => null),
    sleep(probeDeadlineMs).then(() => TIMEOUT_SENTINEL),
  ]);
  return typeof raced === "symbol" ? null : raced;
}

export function newPageReadStats(): PageReadStats {
  return {
    ok: 0,
    errors: 0,
    timeouts: 0,
    empty: 0,
    short: 0,
    expectedTotal: null,
    shortestTotal: null,
    latenciesMs: [],
    rendererLatenciesMs: [],
    dispatchLatenciesMs: [],
    dispatchUnmeasured: 0,
    timeoutDispatchLatenciesMs: [],
    timeoutDispatchUnmeasured: 0,
    timeoutPhases: {
      preRenderer: 0,
      inRenderer: 0,
      aboveRenderer: 0,
      unknown: 0,
    },
  };
}
