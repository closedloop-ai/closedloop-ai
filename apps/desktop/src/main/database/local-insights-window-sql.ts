import type { SessionDateWindowField } from "../../shared/session-date-window-contract.js";
import {
  sessionDateWindowNotNullSql,
  sessionDateWindowTsExpr,
} from "../agent-sync/session-date-window.js";
import type { SessionsWindow } from "./local-insights-range.js";

export function currentWindowSpendScopeSql(
  dateWindowField: SessionDateWindowField
): string {
  return `FROM token_usage t
   JOIN sessions s ON s.id = t.session_id
   WHERE ${sessionDateWindowNotNullSql(dateWindowField)}
     AND ${sessionDateWindowTsExpr(dateWindowField)} BETWEEN $1 AND $2`;
}

export function currentWindowCostSql(
  dateWindowField: SessionDateWindowField,
  window: SessionsWindow
): { sql: string; params: string[] } {
  const predicate = sessionsWindowSql(dateWindowField, window);
  return {
    sql: `SELECT COALESCE(SUM(t.cost_usd_estimated), 0) AS cost
   FROM token_usage t
   JOIN sessions s ON s.id = t.session_id
   WHERE ${predicate.sql}`,
    params: predicate.params,
  };
}

export function priorWindowCostSql(
  dateWindowField: SessionDateWindowField
): string {
  const windowTs = sessionDateWindowTsExpr(dateWindowField);
  return `SELECT COALESCE(SUM(t.cost_usd_estimated), 0) AS cost
   FROM token_usage t
   JOIN sessions s ON s.id = t.session_id
   WHERE ${sessionDateWindowNotNullSql(dateWindowField)}
     AND ${windowTs} >= $1 AND ${windowTs} < $2`;
}

export function sessionsWindowSql(
  dateWindowField: SessionDateWindowField,
  window: SessionsWindow
): { sql: string; params: string[] } {
  const windowTs = sessionDateWindowTsExpr(dateWindowField);
  const conditions = [sessionDateWindowNotNullSql(dateWindowField)];
  const params: string[] = [];
  if (window.startDate) {
    params.push(window.startDate);
    conditions.push(`${windowTs} >= $${params.length}`);
  }
  if (window.endDate) {
    params.push(window.endDate);
    conditions.push(`${windowTs} <= $${params.length}`);
  }
  return { sql: conditions.join(" AND "), params };
}
