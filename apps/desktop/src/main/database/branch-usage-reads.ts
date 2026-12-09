import type { BillingMode } from "../../shared/billing-mode.js";
import {
  billingModeAt,
  resolveBillingModesNonBlocking,
} from "../cost/billing-mode-detector.js";
import type { BranchUsageTokenRow } from "./branch-reads.js";
import { branchUsageEventFingerprintSql } from "./branch-usage-event-fingerprint.js";
import {
  type BranchUsageEventWindowBounds,
  branchUsageEventWindowSql,
} from "./branch-usage-event-window-sql.js";
import {
  mapBranchUsageCacheWriteTiers,
  mapBranchUsageTokenCounts,
} from "./branch-usage-token-counts.js";
import type { DbHostPrisma } from "./prisma-client.js";

function branchTokenColumnTextSql(
  tokenExpr: string,
  baselineExpr?: string
): string {
  if (baselineExpr) {
    return `CAST(COALESCE(${tokenExpr}, 0) + COALESCE(${baselineExpr}, 0) AS TEXT)`;
  }
  return `CAST(${tokenExpr} AS TEXT)`;
}

type TokenUsageRawRow = {
  session_id: string;
  model: string;
  input_tokens: string | null;
  output_tokens: string | null;
  cache_read_tokens: string | null;
  cache_write_tokens: string | null;
  cache_write_5m_tokens: string | null;
  cache_write_1h_tokens: string | null;
  created_at: string | null;
  session_started_at: string | null;
  cost_usd_estimated: number | null;
};

type BranchBillingModeRow = {
  billing_mode: string | null;
  harness: string | null;
};

function resolveBranchRowBillingModes(
  rows: readonly BranchBillingModeRow[]
): Promise<BillingMode[]> {
  return resolveBillingModesNonBlocking(
    rows.map((row) => ({ billingMode: row.billing_mode, harness: row.harness }))
  );
}

function mapTokenUsageRawRow(
  row: TokenUsageRawRow,
  billingMode: string | null
): BranchUsageTokenRow {
  return {
    sessionId: row.session_id,
    model: row.model,
    ...mapBranchUsageTokenCounts(row, "branch_usage"),
    ...mapBranchUsageCacheWriteTiers(row, "branch_usage"),
    billingMode,
    createdAt: row.created_at,
    sessionStartedAt: row.session_started_at,
    costUsdEstimated:
      row.cost_usd_estimated == null ? null : Number(row.cost_usd_estimated),
  };
}

export function readBranchUsageTokenRows(
  prisma: DbHostPrisma,
  branchLinkedSessionSubquery: string
): Promise<BranchUsageTokenRow[]> {
  return prisma.client
    .$queryRawUnsafe<
      (TokenUsageRawRow & {
        billing_mode: string | null;
        harness: string | null;
      })[]
    >(
      `SELECT
         tu.session_id,
         tu.model,
         ${branchTokenColumnTextSql("tu.input_tokens", "tu.baseline_input")} AS input_tokens,
         ${branchTokenColumnTextSql("tu.output_tokens", "tu.baseline_output")} AS output_tokens,
         ${branchTokenColumnTextSql("tu.cache_read_tokens", "tu.baseline_cache_read")} AS cache_read_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_tokens", "tu.baseline_cache_write")} AS cache_write_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_5m_tokens")} AS cache_write_5m_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_1h_tokens")} AS cache_write_1h_tokens,
         s.billing_mode,
         s.harness,
         tu.created_at,
         s.started_at AS session_started_at,
         tu.cost_usd_estimated
       FROM token_usage tu
       JOIN sessions s ON s.id = tu.session_id
       WHERE tu.session_id IN (${branchLinkedSessionSubquery})
       ORDER BY tu.session_id ASC, tu.model ASC`
    )
    .then(async (rows) => {
      const modes = await resolveBranchRowBillingModes(rows);
      return rows.map((row, index) =>
        mapTokenUsageRawRow(row, billingModeAt(modes, index))
      );
    });
}

export function readBranchAnalyticsTokenRows(
  prisma: DbHostPrisma,
  branchLinkedSessionSubquery: string
): Promise<BranchUsageTokenRow[]> {
  return prisma.client
    .$queryRawUnsafe<TokenUsageRawRow[]>(
      `SELECT
         tu.session_id,
         tu.model,
         ${branchTokenColumnTextSql("tu.input_tokens", "tu.baseline_input")} AS input_tokens,
         ${branchTokenColumnTextSql("tu.output_tokens", "tu.baseline_output")} AS output_tokens,
         ${branchTokenColumnTextSql("tu.cache_read_tokens", "tu.baseline_cache_read")} AS cache_read_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_tokens", "tu.baseline_cache_write")} AS cache_write_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_5m_tokens")} AS cache_write_5m_tokens,
         ${branchTokenColumnTextSql("tu.cache_write_1h_tokens")} AS cache_write_1h_tokens,
         tu.created_at,
         s.started_at AS session_started_at,
         tu.cost_usd_estimated
       FROM token_usage tu
       JOIN sessions s ON s.id = tu.session_id
       WHERE tu.session_id IN (${branchLinkedSessionSubquery})
       ORDER BY tu.session_id ASC, tu.model ASC`
    )
    .then((rows) => rows.map((row) => mapTokenUsageRawRow(row, null)));
}

export function readBranchUsageEventRows(
  prisma: DbHostPrisma,
  branchLinkedSessionSubquery: string,
  bounds?: BranchUsageEventWindowBounds
): Promise<BranchUsageTokenRow[]> {
  const params: unknown[] = [];
  const windowClause = branchUsageEventWindowSql(bounds, params);
  return prisma.client
    .$queryRawUnsafe<
      {
        event_row_id: string;
        event_fingerprint: string;
        session_id: string;
        model: string;
        input_tokens: string | null;
        output_tokens: string | null;
        cache_read_tokens: string | null;
        cache_write_tokens: string | null;
        cache_write_5m_tokens: string | null;
        cache_write_1h_tokens: string | null;
        billing_mode: string | null;
        harness: string | null;
        created_at: string | null;
        session_started_at: string | null;
        cost_usd_estimated: number | null;
      }[]
    >(
      `SELECT
         CAST(te.rowid AS TEXT) AS event_row_id,
         ${branchUsageEventFingerprintSql("te")} AS event_fingerprint,
         te.session_id AS session_id,
         te.model AS model,
         ${branchTokenColumnTextSql("COALESCE(te.input_tokens, 0)")} AS input_tokens,
         ${branchTokenColumnTextSql("COALESCE(te.output_tokens, 0)")} AS output_tokens,
         ${branchTokenColumnTextSql("COALESCE(te.cache_read_tokens, 0)")} AS cache_read_tokens,
         ${branchTokenColumnTextSql("COALESCE(te.cache_write_tokens, 0)")} AS cache_write_tokens,
         ${branchTokenColumnTextSql("te.cache_write_5m_tokens")} AS cache_write_5m_tokens,
         ${branchTokenColumnTextSql("te.cache_write_1h_tokens")} AS cache_write_1h_tokens,
         s.billing_mode AS billing_mode,
         s.harness AS harness,
         te.created_at AS created_at,
         s.started_at AS session_started_at,
         te.cost_usd_estimated AS cost_usd_estimated
       FROM token_events te
       JOIN sessions s ON s.id = te.session_id
       WHERE te.session_id IN (${branchLinkedSessionSubquery})
         ${windowClause}
       ORDER BY te.session_id ASC, te.created_at ASC`,
      ...params
    )
    .then(async (rows) => {
      const modes = await resolveBranchRowBillingModes(rows);
      return rows.map((row, index) => ({
        eventRowId: row.event_row_id,
        eventFingerprint: row.event_fingerprint,
        sessionId: row.session_id,
        model: row.model,
        ...mapBranchUsageTokenCounts(row, "branch_event"),
        ...mapBranchUsageCacheWriteTiers(row, "branch_event"),
        billingMode: billingModeAt(modes, index),
        createdAt: row.created_at,
        sessionStartedAt: row.session_started_at ?? null,
        costUsdEstimated:
          row.cost_usd_estimated == null
            ? null
            : Number(row.cost_usd_estimated),
      }));
    });
}
