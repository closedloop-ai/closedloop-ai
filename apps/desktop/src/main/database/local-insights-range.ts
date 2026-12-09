import type { InsightsPeriod } from "@closedloop-ai/loops-api/insights";
import { InsightsPeriod as InsightsPeriodValues } from "@closedloop-ai/loops-api/insights";
import {
  stableUtcDayEnd,
  stableUtcDayStart,
  stableUtcDayWindow,
  stableUtcPriorWindow,
  stableUtcWindowElapsedEnd,
} from "@closedloop-ai/loops-api/stable-utc-window";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import { formatLocalDayKey } from "./db-helpers.js";
import { TREND_LOOKBACK_DAYS } from "./insights-trend-window.js";

const EPOCH_ISO = new Date(0).toISOString();

export type Range = {
  startIso: string;
  endIso: string;
  elapsedEndIso: string;
  trendStartIso: string;
  priorStartIso: string;
  priorEndIso: string;
  dateWindowField: typeof SESSIONS_SURFACE_DATE_WINDOW_FIELD;
  sessionsWindow: SessionsWindow;
};

export function resolveRange(period: InsightsPeriod, now: Date): Range {
  const dateWindowField = SESSIONS_SURFACE_DATE_WINDOW_FIELD;
  const end = stableUtcDayEnd(now);
  const endIso = end.toISOString();
  const elapsedEndIso = stableUtcWindowElapsedEnd(end, now).toISOString();
  const trendDays =
    period === InsightsPeriodValues.All
      ? TREND_LOOKBACK_DAYS
      : Math.min(Number(period), TREND_LOOKBACK_DAYS);
  const trendStartIso = stableUtcDayStart(now, -trendDays + 1).toISOString();
  if (period === InsightsPeriodValues.All) {
    return {
      startIso: EPOCH_ISO,
      endIso,
      elapsedEndIso,
      trendStartIso,
      priorStartIso: EPOCH_ISO,
      priorEndIso: EPOCH_ISO,
      dateWindowField,
      sessionsWindow: {},
    };
  }
  const { start } = stableUtcDayWindow(Number(period), now);
  const prior = stableUtcPriorWindow(start, end, new Date(elapsedEndIso));
  return {
    startIso: start.toISOString(),
    endIso,
    elapsedEndIso,
    trendStartIso,
    priorStartIso: (prior?.start ?? new Date(0)).toISOString(),
    priorEndIso: (prior?.end ?? new Date(0)).toISOString(),
    dateWindowField,
    sessionsWindow: { startDate: start.toISOString(), endDate: endIso },
  };
}

export function eachDay(startIso: string, endIso: string): string[] {
  const keys: string[] = [];
  const cursor = new Date(startIso);
  cursor.setHours(0, 0, 0, 0);
  const end = new Date(endIso);
  end.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= end.getTime()) {
    keys.push(formatLocalDayKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

export type SessionsWindow = { startDate?: string; endDate?: string };
