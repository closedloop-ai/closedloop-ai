import {
  type InsightsPeriod,
  SPEND_OUTCOME_ORDER,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import {
  type ModelRightSizingRow,
  ModelVerdict,
  type RecoverableWasteEstimate,
  type SpendOutcomeRow,
  type TokenOpsWasteInsightsResponse,
  TokenOpsWidget,
} from "@repo/api/src/types/session-analytics";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { resolvePeriodRange } from "./service/period";
import { type InsightsScopeContext, sessionScopeSql } from "./service/scope";
import {
  isLostSession,
  isRecoverableWasteBasis,
  type OutcomeSignals,
  outcomeOf,
} from "./session-analytics-classify";
import {
  fetchModelMedianTokens,
  fetchModelSpendGrid,
  fetchSpendGrid,
  type ModelMedianRow,
  type ModelSpendGridRow,
  type SpendGridRow,
} from "./tokenops-waste-queries";
import { runWidget, unavailableKeysOf, valueOr } from "./widget-fanout";

const CENTS = 100;
const PERCENT = 100;
const TOKENS_PER_MILLION = 1_000_000;
const HALF = 2;

export const RECOVERY_LOW_RATE = 0.35;
export const RECOVERY_HIGH_RATE = 0.7;

export const MIN_GRADED_SESSIONS = 12;

export const OVERPOWERED_RATE_MULTIPLE = 3;

export const UNDERPOWERED_ERROR_MULTIPLE = 1.4;

function round2(value: number): number {
  return Math.round(value * CENTS) / CENTS;
}

function signalsOfSpendRow(row: SpendGridRow): OutcomeSignals {
  return {
    endsWithError: row.endsWithError,
    producedArtifact: row.producedArtifact,
    status: row.status,
    wallClockMinutes: row.hasWallClock ? 1 : 0,
  };
}

function usdOf(row: SpendGridRow): number {
  return Number(row.usd ?? 0);
}

export function foldOutcomeRows(
  rows: readonly SpendGridRow[]
): SpendOutcomeRow[] {
  const usdByOutcome = new Map<SpendOutcome, number>();
  const sessionsByOutcome = new Map<SpendOutcome, number>();
  for (const row of rows) {
    const outcome = outcomeOf(signalsOfSpendRow(row));
    usdByOutcome.set(outcome, (usdByOutcome.get(outcome) ?? 0) + usdOf(row));
    sessionsByOutcome.set(
      outcome,
      (sessionsByOutcome.get(outcome) ?? 0) + row.sessions
    );
  }
  return SPEND_OUTCOME_ORDER.map((outcome) => ({
    outcome,
    sessions: sessionsByOutcome.get(outcome) ?? 0,
    usd: round2(usdByOutcome.get(outcome) ?? 0),
  }));
}

export function foldWasteEstimate(
  rows: readonly SpendGridRow[]
): RecoverableWasteEstimate {
  let errorOutcomeUsd = 0;
  let sessions = 0;
  let excludedUnknownUsd = 0;
  for (const row of rows) {
    const signals = signalsOfSpendRow(row);
    if (outcomeOf(signals) === SpendOutcome.Unknown) {
      if (isLostSession(signals)) {
        excludedUnknownUsd += usdOf(row);
      }
      continue;
    }
    if (isRecoverableWasteBasis(signals)) {
      errorOutcomeUsd += usdOf(row);
      sessions += row.sessions;
    }
  }
  return {
    errorOutcomeUsd: round2(errorOutcomeUsd),
    excludedUnknownUsd: round2(excludedUnknownUsd),
    highRate: RECOVERY_HIGH_RATE,
    highUsd: round2(errorOutcomeUsd * RECOVERY_HIGH_RATE),
    lowRate: RECOVERY_LOW_RATE,
    lowUsd: round2(errorOutcomeUsd * RECOVERY_LOW_RATE),
    sessions,
  };
}

type ModelAccumulator = {
  usd: number;
  errorOutcomeUsd: number;
  sessions: number;
  tokens: number;
};

type FleetBaseline = {
  errorShare: number;
  medianRate: number;
  medianSessionTokens: number;
};

type ModelMedians = {
  billed: number | null;
  work: number | null;
};

function shareOf(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

function median(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / HALF);
  if (sorted.length % HALF === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / HALF;
}

function ratePerMillion(accumulator: ModelAccumulator): number {
  return accumulator.tokens > 0
    ? (accumulator.usd / accumulator.tokens) * TOKENS_PER_MILLION
    : 0;
}

function accumulateModels(
  rows: readonly ModelSpendGridRow[]
): Map<string, ModelAccumulator> {
  const byModel = new Map<string, ModelAccumulator>();
  for (const row of rows) {
    let accumulator = byModel.get(row.model);
    if (!accumulator) {
      accumulator = { errorOutcomeUsd: 0, sessions: 0, tokens: 0, usd: 0 };
      byModel.set(row.model, accumulator);
    }
    accumulator.sessions += row.sessions;
    accumulator.usd += usdOf(row);
    accumulator.tokens += Number(row.tokens ?? 0);
    if (outcomeOf(signalsOfSpendRow(row)) === SpendOutcome.Errored) {
      accumulator.errorOutcomeUsd += usdOf(row);
    }
  }
  return byModel;
}

function fleetBaselineOf(
  byModel: Map<string, ModelAccumulator>,
  medians: Map<string, ModelMedians>
): FleetBaseline {
  const graded = [...byModel.entries()].filter(
    ([, accumulator]) => accumulator.sessions >= MIN_GRADED_SESSIONS
  );
  return {
    errorShare: shareOf(
      graded.reduce((sum, [, item]) => sum + item.errorOutcomeUsd, 0),
      graded.reduce((sum, [, item]) => sum + item.usd, 0)
    ),
    medianRate: median(graded.map(([, item]) => ratePerMillion(item))),
    medianSessionTokens: median(workMediansOf(graded, medians)),
  };
}

function resolveVerdict(
  model: { rate: number; errorShare: number; medianWorkTokens: number | null },
  fleet: FleetBaseline
): ModelVerdict {
  if (model.errorShare > fleet.errorShare * UNDERPOWERED_ERROR_MULTIPLE) {
    return ModelVerdict.Underpowered;
  }
  if (
    model.medianWorkTokens !== null &&
    model.rate > fleet.medianRate * OVERPOWERED_RATE_MULTIPLE &&
    model.medianWorkTokens < fleet.medianSessionTokens
  ) {
    return ModelVerdict.Overpowered;
  }
  return ModelVerdict.RightSized;
}

function toModelRow(
  model: string,
  accumulator: ModelAccumulator,
  medians: ModelMedians,
  fleet: FleetBaseline
): ModelRightSizingRow {
  const errorShare = shareOf(accumulator.errorOutcomeUsd, accumulator.usd);
  const graded = accumulator.sessions >= MIN_GRADED_SESSIONS;
  const row: ModelRightSizingRow = {
    errorOutcomeUsd: round2(accumulator.errorOutcomeUsd),
    medianTokens: medians.billed ?? 0,
    model,
    sessions: accumulator.sessions,
    usd: round2(accumulator.usd),
    usdPerSession:
      accumulator.sessions > 0
        ? round2(accumulator.usd / accumulator.sessions)
        : 0,
    verdict: graded
      ? resolveVerdict(
          {
            errorShare,
            medianWorkTokens: medians.work,
            rate: ratePerMillion(accumulator),
          },
          fleet
        )
      : ModelVerdict.Ungraded,
  };
  if (medians.work !== null) {
    row.medianWorkTokens = medians.work;
  }
  if (graded) {
    row.confidencePct = Math.round(errorShare * PERCENT);
  }
  return row;
}

function toMedian(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value);
}

const NO_MEDIANS: ModelMedians = { billed: null, work: null };

function workMediansOf(
  graded: readonly (readonly [string, ModelAccumulator])[],
  medians: Map<string, ModelMedians>
): number[] {
  const values: number[] = [];
  for (const [model] of graded) {
    const work = medians.get(model)?.work;
    if (work !== null && work !== undefined) {
      values.push(work);
    }
  }
  return values;
}

export function foldModelRows(
  rows: readonly ModelSpendGridRow[],
  medianRows: readonly ModelMedianRow[]
): ModelRightSizingRow[] {
  const byModel = accumulateModels(rows);
  const medians = new Map<string, ModelMedians>(
    medianRows.map((row) => [
      row.model,
      {
        billed: toMedian(row.medianTokens),
        work: toMedian(row.medianWorkTokens),
      },
    ])
  );
  const fleet = fleetBaselineOf(byModel, medians);
  return [...byModel.entries()]
    .map(([model, accumulator]) =>
      toModelRow(model, accumulator, medians.get(model) ?? NO_MEDIANS, fleet)
    )
    .sort((a, b) => b.usd - a.usd);
}

function emptyWaste(): RecoverableWasteEstimate {
  return {
    errorOutcomeUsd: 0,
    excludedUnknownUsd: 0,
    highRate: RECOVERY_HIGH_RATE,
    highUsd: 0,
    lowRate: RECOVERY_LOW_RATE,
    lowUsd: 0,
    sessions: 0,
  };
}

export async function fetchTokenOpsWaste(
  ctx: InsightsScopeContext,
  period: InsightsPeriod,
  now: Date = new Date()
): Promise<TokenOpsWasteInsightsResponse> {
  const range = resolvePeriodRange(period, now);
  const scopeSql = sessionScopeSql(ctx);
  const limiter = createDbFanoutLimiter();
  const correlation = {
    organizationId: ctx.organizationId,
    scope: ctx.scope,
    userId: ctx.userId,
  };

  const [spend, models, medians] = await Promise.all([
    runWidget(
      limiter,
      TokenOpsWidget.Outcomes,
      () => fetchSpendGrid(scopeSql, range.start, range.end),
      correlation
    ),
    runWidget(
      limiter,
      TokenOpsWidget.Models,
      () => fetchModelSpendGrid(scopeSql, range.start, range.end),
      correlation
    ),
    runWidget(
      limiter,
      TokenOpsWidget.Models,
      () => fetchModelMedianTokens(scopeSql, range.start, range.end),
      correlation
    ),
  ]);

  const outcomes = spend.ok ? foldOutcomeRows(spend.value) : [];
  const modelsAvailable = models.ok && medians.ok;
  const unavailableWidgets: TokenOpsWidget[] = unavailableKeysOf([spend]);
  if (!spend.ok) {
    unavailableWidgets.push(TokenOpsWidget.Waste);
  }
  if (!modelsAvailable) {
    unavailableWidgets.push(TokenOpsWidget.Models);
  }

  return {
    minGradedSessions: MIN_GRADED_SESSIONS,
    models: modelsAvailable
      ? foldModelRows(valueOr(models, []), valueOr(medians, []))
      : [],
    outcomes,
    totalSpendUsd: round2(outcomes.reduce((sum, row) => sum + row.usd, 0)),
    unavailableWidgets,
    waste: spend.ok ? foldWasteEstimate(spend.value) : emptyWaste(),
  };
}
