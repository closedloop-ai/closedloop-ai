import { type Mock, vi } from "vitest";
import { z } from "zod";

type Numeric = number | bigint | { toNumber: () => number } | null;

type SumsFixture = {
  inputTokens?: Numeric;
  outputTokens?: Numeric;
  cacheReadTokens?: Numeric;
  cacheWriteTokens?: Numeric;
  estimatedCost?: Numeric;
  errorCount?: number | null;
};

export type SessionSummaryTotalsFixture = {
  _count: { _all: number };
  _sum: SumsFixture;
  _min?: { sessionStartedAt: Date | null };
  _max?: { sessionStartedAt: Date | null };
};

type GroupFixture = { _count: { _all: number }; _sum?: SumsFixture };

export type SessionSummarySqlFixtures = {
  totals?: SessionSummaryTotalsFixture;
  tokenUsageByModel?: readonly (GroupFixture & { model: string })[];
  harness?: readonly (GroupFixture & { harness: string })[];
  repository?: readonly (GroupFixture & {
    repositoryFullName: string | null;
  })[];
  model?: readonly (GroupFixture & { model: string | null })[];
  costLedgers?: readonly {
    billingMode: string | null;
    _sum: { estimatedCost: Numeric };
  }[];
  mergedCanonicals?: readonly MergedCanonicalFixture[];
};

export type MergedCanonicalFixture = {
  artifactId: string;
  billingMode: string | null;
  harness: string;
  repositoryFullName: string | null;
  assigneeId: string | null;
  priced: boolean;
};

export const SessionSummaryStatement = {
  Totals: "totals",
  TokenUsageByModel: "tokenUsageByModel",
  Harness: "harness",
  Repository: "repository",
  Model: "model",
  CostLedgers: "costLedgers",
  MergedCanonicals: "mergedCanonicals",
} as const;
export type SessionSummaryStatement =
  (typeof SessionSummaryStatement)[keyof typeof SessionSummaryStatement];

const sqlTextSchema = z.union([
  z.object({ sql: z.string() }).transform(({ sql }) => sql),
  z
    .object({ strings: z.array(z.string()) })
    .transform(({ strings }) => strings.join("")),
]);

export function sessionSummaryStatementOf(
  sql: unknown
): SessionSummaryStatement | null {
  const parsed = sqlTextSchema.safeParse(sql);
  if (!parsed.success) {
    return null;
  }
  const text = parsed.data;
  if (text.includes("min(sd.session_started_at)")) {
    return SessionSummaryStatement.Totals;
  }
  if (text.includes("FROM agent_session_token_usage tu")) {
    return SessionSummaryStatement.TokenUsageByModel;
  }
  if (text.includes("copy.canonical_copy_id = sd.artifact_id")) {
    return SessionSummaryStatement.MergedCanonicals;
  }
  if (
    text.includes('sd.billing_mode AS "billingMode"') &&
    text.includes('sum(sd.estimated_cost) AS "estimatedCost"')
  ) {
    return SessionSummaryStatement.CostLedgers;
  }
  if (text.includes('sd.harness AS "key"')) {
    return SessionSummaryStatement.Harness;
  }
  if (text.includes('sd.repository_full_name AS "key"')) {
    return SessionSummaryStatement.Repository;
  }
  if (text.includes('sd.model AS "key"')) {
    return SessionSummaryStatement.Model;
  }
  return null;
}

export function sessionSummarySqlMock(
  fixtures: SessionSummarySqlFixtures,
  fallback: (sql: unknown) => unknown = () => []
): Mock<(sql: unknown) => Promise<unknown>> {
  return vi.fn((sql: unknown) =>
    Promise.resolve(answerSessionSummaryStatement(fixtures, sql, fallback))
  );
}

export function answerSessionSummaryStatement(
  fixtures: SessionSummarySqlFixtures,
  sql: unknown,
  fallback: (sql: unknown) => unknown = () => []
): unknown {
  const statement = sessionSummaryStatementOf(sql);
  if (statement === null) {
    return fallback(sql);
  }
  return SUMMARY_ROWS[statement](fixtures);
}

const SUMMARY_ROWS: Record<
  SessionSummaryStatement,
  (fixtures: SessionSummarySqlFixtures) => unknown[]
> = {
  [SessionSummaryStatement.Totals]: ({ totals }) =>
    totals
      ? [
          {
            count: totals._count._all,
            ...sumsRow(totals._sum),
            minStartedAt: totals._min?.sessionStartedAt ?? null,
            maxStartedAt: totals._max?.sessionStartedAt ?? null,
          },
        ]
      : [],
  [SessionSummaryStatement.TokenUsageByModel]: ({ tokenUsageByModel }) =>
    (tokenUsageByModel ?? []).map((group) => groupRow(group.model, group)),
  [SessionSummaryStatement.Harness]: ({ harness }) =>
    (harness ?? []).map((group) => groupRow(group.harness, group)),
  [SessionSummaryStatement.Repository]: ({ repository }) =>
    (repository ?? []).map((group) =>
      groupRow(group.repositoryFullName, group)
    ),
  [SessionSummaryStatement.Model]: ({ model }) =>
    (model ?? []).map((group) => groupRow(group.model, group)),
  [SessionSummaryStatement.CostLedgers]: ({ costLedgers }) =>
    (costLedgers ?? []).map((row) => ({
      billingMode: row.billingMode,
      estimatedCost: row._sum.estimatedCost,
    })),
  [SessionSummaryStatement.MergedCanonicals]: ({ mergedCanonicals }) => [
    ...(mergedCanonicals ?? []),
  ],
};

function groupRow(key: string | null, group: GroupFixture) {
  return { key, count: group._count._all, ...sumsRow(group._sum ?? {}) };
}

function sumsRow(sums: SumsFixture) {
  return {
    inputTokens: sums.inputTokens ?? null,
    outputTokens: sums.outputTokens ?? null,
    cacheReadTokens: sums.cacheReadTokens ?? null,
    cacheWriteTokens: sums.cacheWriteTokens ?? null,
    estimatedCost: sums.estimatedCost ?? null,
    errorCount: sums.errorCount ?? null,
  };
}
