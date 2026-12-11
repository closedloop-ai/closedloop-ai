import { TREND_LOOKBACK_DAYS } from "../../../src/main/database/insights-trend-window.js";

const MS_PER_DAY = 86_400_000;

const SEED_DAYS_AGO = 7;

if (SEED_DAYS_AGO >= TREND_LOOKBACK_DAYS) {
  throw new Error(
    `SEED_DAYS_AGO (${SEED_DAYS_AGO}) must stay inside the ${TREND_LOOKBACK_DAYS}-day trend window`
  );
}

export function insightsTrendSeedAt(now: Date = new Date()): Date {
  return new Date(now.getTime() - SEED_DAYS_AGO * MS_PER_DAY);
}

export function insightsTrendSeedIso(now: Date = new Date()): string {
  return insightsTrendSeedAt(now).toISOString();
}
