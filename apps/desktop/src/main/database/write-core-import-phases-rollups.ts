import { upsertActivityMetricsRollup } from "./activity-metrics.js";
import type { Prisma } from "./generated/client.js";
import type { ImportSessionContext } from "./import-session-context.js";
import { upsertSessionAnalyticsRollup } from "./session-analytics-rollup.js";
import { rollUpSessionAuthoritativeCost } from "./session-authoritative-cost.js";
import { updateSessionCostRollup } from "./token-cost-writes.js";

export async function importPhaseDerivedRollups(
  tx: Prisma.TransactionClient,
  ctx: DerivedRollupContext,
  recomputeLastActivityAt: (
    tx: Prisma.TransactionClient,
    sessionId: string
  ) => Promise<void>,
  replaceComponentUsage = true
): Promise<void> {
  const { session, now } = ctx;
  const pricing = await readTokenUsagePricingCounts(tx, session.sessionId);
  if (everyTokenUsageRowIsPriced(pricing)) {
    await updateSessionCostRollup(tx, session.sessionId);
  } else if (pricing.pricedRows > 0) {
    ctx.log(partiallyPricedRollupReport(session.sessionId, pricing));
  }
  await rollUpSessionAuthoritativeCost(tx, session.sessionId, now);
  await upsertSessionAnalyticsRollup(tx, session.sessionId, now, {
    replaceComponentUsage,
    log: ctx.log,
  });
  await recomputeLastActivityAt(tx, session.sessionId);
}

export async function importPhaseActivityMetrics(
  tx: Prisma.TransactionClient,
  ctx: ImportSessionContext
): Promise<void> {
  await upsertActivityMetricsRollup(tx, ctx.session.sessionId, ctx.now);
}

type DerivedRollupContext = Pick<
  ImportSessionContext,
  "session" | "now" | "log"
>;

type TokenUsagePricingCounts = {
  usageRows: number;
  pricedRows: number;
};

async function readTokenUsagePricingCounts(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<TokenUsagePricingCounts> {
  const rows = await tx.$queryRawUnsafe<
    { usage_rows: number | bigint; priced_rows: number | bigint }[]
  >(
    `SELECT COUNT(*) AS usage_rows, COUNT(cost_usd_estimated) AS priced_rows
       FROM token_usage
      WHERE session_id = $1`,
    sessionId
  );
  return {
    usageRows: Number(rows[0]?.usage_rows ?? 0),
    pricedRows: Number(rows[0]?.priced_rows ?? 0),
  };
}

function everyTokenUsageRowIsPriced(pricing: TokenUsagePricingCounts): boolean {
  return pricing.pricedRows === pricing.usageRows;
}

function partiallyPricedRollupReport(
  sessionId: string,
  pricing: TokenUsagePricingCounts
): string {
  return `session_cost_rollup ${sessionId}: skipped, ${pricing.pricedRows} of ${pricing.usageRows} token_usage rows priced; the stored total is left stale rather than recomputed from a partially priced population`;
}
