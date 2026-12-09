import { Prisma, withDb } from "@repo/database";
import type { SessionSummaryCohort } from "./session-summary-cohort";
import type { SessionCostGroupRow } from "./usage-cost-split";

type SummarySum = Prisma.Decimal | null;

export type SessionSummaryTotals = {
  _count: { _all: number };
  _sum: {
    inputTokens: SummarySum;
    outputTokens: SummarySum;
    cacheReadTokens: SummarySum;
    cacheWriteTokens: SummarySum;
    estimatedCost: SummarySum;
  };
  _min: { sessionStartedAt: Date | null };
  _max: { sessionStartedAt: Date | null };
};

type TotalsRow = {
  count: number;
  inputTokens: SummarySum;
  outputTokens: SummarySum;
  cacheReadTokens: SummarySum;
  cacheWriteTokens: SummarySum;
  estimatedCost: SummarySum;
  minStartedAt: Date | null;
  maxStartedAt: Date | null;
};

export async function readSessionSummaryTotals(
  cohort: SessionSummaryCohort
): Promise<SessionSummaryTotals> {
  const [row] = await withDb((db) =>
    db.$queryRaw<TotalsRow[]>(Prisma.sql`
      SELECT
        count(*)::int AS "count",
        ${TOKEN_AND_COST_SUMS_SQL},
        min(sd.session_started_at) AS "minStartedAt",
        max(sd.session_started_at) AS "maxStartedAt"
      FROM ${cohort.fromSql}
      WHERE ${cohort.whereSql}
    `)
  );
  return {
    _count: { _all: Number(row?.count ?? 0) },
    _sum: tokenAndCostSums(row),
    _min: { sessionStartedAt: row?.minStartedAt ?? null },
    _max: { sessionStartedAt: row?.maxStartedAt ?? null },
  };
}

export type SessionSummaryGroup = {
  _count: { _all: number };
  _sum: SessionSummaryTotals["_sum"] & { errorCount: number | null };
};

type GroupRow = Omit<TotalsRow, "minStartedAt" | "maxStartedAt"> & {
  key: string | null;
  errorCount: number | null;
};

export async function readSessionSummaryGroups(
  cohort: SessionSummaryCohort,
  column: SessionSummaryGroupColumn
): Promise<(SessionSummaryGroup & { key: string | null })[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<GroupRow[]>(Prisma.sql`
      SELECT
        ${GROUP_COLUMN_SQL[column]} AS "key",
        count(*)::int AS "count",
        ${TOKEN_AND_COST_SUMS_SQL},
        sum(sd.error_count)::float8 AS "errorCount"
      FROM ${cohort.fromSql}
      WHERE ${cohort.whereSql}
      GROUP BY 1
    `)
  );
  return rows.map((row) => ({
    key: row.key,
    _count: { _all: Number(row.count) },
    _sum: { ...tokenAndCostSums(row), errorCount: row.errorCount },
  }));
}

export const SessionSummaryGroupColumn = {
  Harness: "harness",
  Repository: "repository",
  Model: "model",
} as const;
export type SessionSummaryGroupColumn =
  (typeof SessionSummaryGroupColumn)[keyof typeof SessionSummaryGroupColumn];

const GROUP_COLUMN_SQL: Record<SessionSummaryGroupColumn, Prisma.Sql> = {
  [SessionSummaryGroupColumn.Harness]: Prisma.sql`sd.harness`,
  [SessionSummaryGroupColumn.Repository]: Prisma.sql`sd.repository_full_name`,
  [SessionSummaryGroupColumn.Model]: Prisma.sql`sd.model`,
};

export async function readSessionSummaryTokenUsageByModel(
  cohort: SessionSummaryCohort
): Promise<(SessionSummaryGroup & { model: string })[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<(GroupRow & { key: string })[]>(Prisma.sql`
      SELECT
        tu.model AS "key",
        count(*)::int AS "count",
        sum(tu.input_tokens) AS "inputTokens",
        sum(tu.output_tokens) AS "outputTokens",
        sum(tu.cache_read_tokens) AS "cacheReadTokens",
        sum(tu.cache_write_tokens) AS "cacheWriteTokens",
        sum(tu.estimated_cost) AS "estimatedCost",
        NULL::float8 AS "errorCount"
      FROM agent_session_token_usage tu
      WHERE tu.agent_session_id IN (${cohort.idSql})
      GROUP BY tu.model
    `)
  );
  return rows.map((row) => ({
    model: row.key,
    _count: { _all: Number(row.count) },
    _sum: { ...tokenAndCostSums(row), errorCount: null },
  }));
}

type CostLedgerRow = {
  billingMode: string | null;
  estimatedCost: SummarySum;
};

export async function readSessionSummaryCostLedgers(
  cohort: SessionSummaryCohort
): Promise<SessionCostGroupRow[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<CostLedgerRow[]>(Prisma.sql`
      SELECT
        sd.billing_mode AS "billingMode",
        sum(sd.estimated_cost) AS "estimatedCost"
      FROM ${cohort.fromSql}
      WHERE ${cohort.whereSql}
      GROUP BY 1
    `)
  );
  return rows.map((row) => ({
    billingMode: row.billingMode,
    _sum: { estimatedCost: row.estimatedCost },
  }));
}

export async function readSessionSummaryCohortIds(
  cohort: SessionSummaryCohort
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(cohort.idSql)
  );
  return rows.map((row) => row.id);
}

const TOKEN_AND_COST_SUMS_SQL = Prisma.sql`
  sum(sd.input_tokens) AS "inputTokens",
  sum(sd.output_tokens) AS "outputTokens",
  sum(sd.cache_read_tokens) AS "cacheReadTokens",
  sum(sd.cache_write_tokens) AS "cacheWriteTokens",
  sum(sd.estimated_cost) AS "estimatedCost"`;

function tokenAndCostSums(
  row: Omit<TotalsRow, "count" | "minStartedAt" | "maxStartedAt"> | undefined
): SessionSummaryTotals["_sum"] {
  return {
    inputTokens: row?.inputTokens ?? null,
    outputTokens: row?.outputTokens ?? null,
    cacheReadTokens: row?.cacheReadTokens ?? null,
    cacheWriteTokens: row?.cacheWriteTokens ?? null,
    estimatedCost: row?.estimatedCost ?? null,
  };
}
