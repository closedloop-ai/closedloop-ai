import {
  SPEND_OUTCOME_LABELS_WITH_RUNNING,
  SPEND_OUTCOME_ORDER_WITH_RUNNING,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import type { CategoryBucket } from "@repo/api/src/types/insights";
import { Prisma, withDb } from "@repo/database";
import { bucketByLabelCounts } from "@/app/insights/service/buckets";

export type TokenTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export function tokenDistributionBuckets(
  totals: TokenTotals
): CategoryBucket[] {
  return [
    { key: "input", label: "Input", value: totals.inputTokens },
    { key: "output", label: "Output", value: totals.outputTokens },
    { key: "cache-read", label: "Cache read", value: totals.cacheReadTokens },
    {
      key: "cache-write",
      label: "Cache write",
      value: totals.cacheWriteTokens,
    },
  ];
}

type SpendBreakdownRow = {
  field: "model" | "outcome";
  model: string | null;
  outcome: string | null;
  cost: number;
};

export type AgentsSpendBreakdowns = {
  modelBreakdown: CategoryBucket[];
  spendByOutcome: CategoryBucket[];
};

export async function fetchAgentsSpendBreakdowns(
  scopeSql: Prisma.Sql,
  start: Date,
  end: Date
): Promise<AgentsSpendBreakdowns> {
  const rows = await withDb((db) =>
    db.$queryRaw<SpendBreakdownRow[]>(
      Prisma.sql`
        SELECT
          CASE WHEN GROUPING(model) = 0 THEN 'model' ELSE 'outcome' END AS field,
          model,
          outcome,
          SUM(cost)::float8 AS cost
        FROM (
          SELECT
            tu.model AS model,
            -- Terminality and verdict are independent facts. ends_with_error
            -- carries only the verdict and is stamped non-null on ACTIVE rows
            -- too, so a live session's false must NOT be read as "ended clean".
            -- session_ended_at IS NULL is this surface's existing definition of
            -- an open session (the runtime rollup treats the same rows as
            -- contributing zero elapsed time).
            CASE
              WHEN s.session_ended_at IS NULL THEN ${SpendOutcome.Running}
              WHEN s.ends_with_error IS TRUE THEN ${SpendOutcome.Errored}
              WHEN s.ends_with_error IS FALSE THEN ${SpendOutcome.Clean}
              ELSE ${SpendOutcome.Unknown}
            END AS outcome,
            tu.estimated_cost AS cost
          FROM agent_session_token_usage tu
          JOIN session_detail s ON s.artifact_id = tu.agent_session_id
          JOIN artifacts a ON a.id = s.artifact_id
          WHERE s.session_started_at >= ${start}
            AND s.session_started_at <= ${end}
            AND (${scopeSql})
        ) scoped
        GROUP BY GROUPING SETS ((model), (outcome))
      `
    )
  );

  return {
    modelBreakdown: modelBucketsFrom(rows),
    spendByOutcome: outcomeBucketsFrom(rows),
  };
}

function modelBucketsFrom(rows: SpendBreakdownRow[]): CategoryBucket[] {
  return bucketByLabelCounts(
    rows
      .filter((row) => row.field === "model" && row.model !== null)
      .map((row) => ({
        label: row.model ?? "",
        value: roundCents(Number(row.cost ?? 0)),
      }))
  );
}

function outcomeBucketsFrom(rows: SpendBreakdownRow[]): CategoryBucket[] {
  const totals = new Map<SpendOutcome, number>(
    SPEND_OUTCOME_ORDER_WITH_RUNNING.map((outcome) => [outcome, 0])
  );
  for (const row of rows) {
    if (row.field !== "outcome") {
      continue;
    }
    const outcome = asSpendOutcome(row.outcome);
    totals.set(outcome, (totals.get(outcome) ?? 0) + Number(row.cost ?? 0));
  }

  const exact = SPEND_OUTCOME_ORDER_WITH_RUNNING.map(
    (outcome) => totals.get(outcome) ?? 0
  );
  const allocated = allocateCents(
    exact,
    exact.reduce((sum, value) => sum + value, 0)
  );
  return SPEND_OUTCOME_ORDER_WITH_RUNNING.map((outcome, index) => ({
    key: outcome,
    label: SPEND_OUTCOME_LABELS_WITH_RUNNING[outcome],
    value: allocated[index] ?? 0,
  }));
}

const CENTS_SCALE = 100;

function asSpendOutcome(value: string | null): SpendOutcome {
  const match = SPEND_OUTCOME_ORDER_WITH_RUNNING.find(
    (outcome) => outcome === value
  );
  return match ?? SpendOutcome.Unknown;
}

function allocateCents(values: number[], targetTotal: number): number[] {
  const floors = values.map((value) => Math.floor(value * CENTS_SCALE));
  const targetCents = Math.round(targetTotal * CENTS_SCALE);
  let leftover = targetCents - floors.reduce((sum, cents) => sum + cents, 0);

  const order = values
    .map((value, index) => ({
      index,
      remainder: value * CENTS_SCALE - floors[index],
    }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);

  const cents = [...floors];
  for (const { index } of order) {
    if (leftover <= 0) {
      break;
    }
    cents[index] += 1;
    leftover -= 1;
  }
  return cents.map((value) => value / CENTS_SCALE);
}

export function roundCents(value: number): number {
  return Math.round(value * CENTS_SCALE) / CENTS_SCALE;
}
