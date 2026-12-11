import { WEB_SEARCH_COST_PER_REQUEST_USD } from "@repo/cost/harness-cost-parity";
import { SESSION_WEB_SEARCH_REQUESTS_JSON_PATH } from "@repo/cost/session-web-search-cost";
import {
  type EstimateTokenCostResult,
  estimateTokenCost,
} from "../../shared/token-cost.js";
import { reportTokenCostPricingMiss } from "../cost/token-cost-pricing-miss.js";
import {
  MODEL_PRICING_SOURCE_WEAKEST_FIRST,
  ModelPricingCurrency,
  ModelPricingSource,
} from "../model-pricing/model-pricing-fixture.js";
import { tokenCountValue } from "./db-helpers.js";
import type { TokenUsagePricingRow } from "./db-row-types.js";
import type { Prisma } from "./generated/client.js";
import {
  type PersistedTokenEventRecord,
  serializeTokenEventCostSummary,
  type TokenEventRecord,
} from "./token-event-contract.js";
import { TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER } from "./token-parity.js";

export function webSearchCostSql(metadataCol: string): string {
  return `(MAX(0, CAST(COALESCE(
     CASE WHEN json_valid(${metadataCol})
          THEN json_extract(${metadataCol}, '${SESSION_WEB_SEARCH_REQUESTS_JSON_PATH}')
          ELSE 0 END, 0
   ) AS INTEGER)) * ${WEB_SEARCH_COST_PER_REQUEST_USD})`;
}

export function costSourcePrecedenceSql(firstParamIndex: number): string {
  const whens = MODEL_PRICING_SOURCE_WEAKEST_FIRST.map((_, i) => {
    const param = `$${firstParamIndex + i}`;
    return `WHEN SUM(CASE WHEN cost_source = ${param} THEN 1 ELSE 0 END) > 0 THEN ${param}`;
  }).join("\n         ");
  return `CASE
         ${whens}
         ELSE NULL
       END`;
}

export const TOKEN_COST_CONSERVATION_RELATIVE_EPS = 1e-9;

export function tokenCostsConserved(a: number, b: number): boolean {
  return (
    Math.abs(a - b) <=
    TOKEN_COST_CONSERVATION_RELATIVE_EPS * Math.max(1, Math.abs(a), Math.abs(b))
  );
}

export const TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY = `SELECT session_id, model,
    COALESCE(SUM(input_tokens), 0) AS i,
    COALESCE(SUM(output_tokens), 0) AS o,
    COALESCE(SUM(cache_read_tokens), 0) AS cr,
    COALESCE(SUM(cache_write_tokens), 0) AS cw,
    COALESCE(SUM(cache_write_5m_tokens), 0) AS cw5m,
    COALESCE(SUM(cache_write_1h_tokens), 0) AS cw1h,
    COALESCE(SUM(CASE WHEN cache_write_1h_tokens IS NULL THEN 0 ELSE 1 END), 0) AS ttl_reported,
    COALESCE(SUM(cost_usd_estimated), 0) AS cost,
    COALESCE(SUM(CASE WHEN cost_usd_estimated IS NULL THEN 1 ELSE 0 END), 0) AS unpriced,
    COUNT(*) AS event_count
  FROM token_events
  GROUP BY session_id, model`;

export type TokenEventConservationSums = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  ttlReportedCount: number;
  costUsd: number;
  unpricedCount: number;
  eventCount: number;
};

function buildModelFilterClause(
  models: string[] | undefined,
  paramOffset: number
): { uniqueModels: string[] | null; modelFilter: string } {
  const uniqueModels =
    models === undefined
      ? null
      : [...new Set(models.filter((m) => m.length > 0))].sort();
  const modelFilter =
    uniqueModels === null || uniqueModels.length === 0
      ? ""
      : ` AND model IN (${uniqueModels.map((_, i) => `$${i + paramOffset}`).join(", ")})`;
  return { uniqueModels, modelFilter };
}

async function selectTokenEventConservationSums(
  tx: Prisma.TransactionClient,
  sessionId: string,
  models?: string[]
): Promise<Map<string, TokenEventConservationSums>> {
  const { uniqueModels, modelFilter } = buildModelFilterClause(models, 2);
  if (uniqueModels?.length === 0) {
    return new Map();
  }
  const rows = await tx.$queryRawUnsafe<TokenEventConservationSumRow[]>(
    `SELECT model, i, o, cr, cw, cw5m, cw1h, ttl_reported, cost, unpriced, event_count
       FROM (${TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY})
      WHERE session_id = $1${modelFilter}`,
    ...(uniqueModels === null ? [sessionId] : [sessionId, ...uniqueModels])
  );
  return new Map(rows.map((row) => [row.model, conservationSumsFromRow(row)]));
}

export type TokenEventConservationSumRow = {
  session_id?: string;
  model: string;
  i: unknown;
  o: unknown;
  cr: unknown;
  cw: unknown;
  cw5m: unknown;
  cw1h: unknown;
  ttl_reported: unknown;
  cost: number | null;
  unpriced: unknown;
  event_count: unknown;
};

export function conservationSumsFromRow(
  row: TokenEventConservationSumRow
): TokenEventConservationSums {
  return {
    inputTokens: tokenCountValue(row.i, "conservation.input"),
    outputTokens: tokenCountValue(row.o, "conservation.output"),
    cacheReadTokens: tokenCountValue(row.cr, "conservation.cache_read"),
    cacheWriteTokens: tokenCountValue(row.cw, "conservation.cache_write"),
    cacheWrite5mTokens: tokenCountValue(
      row.cw5m,
      "conservation.cache_write_5m"
    ),
    cacheWrite1hTokens: tokenCountValue(
      row.cw1h,
      "conservation.cache_write_1h"
    ),
    ttlReportedCount: tokenCountValue(
      row.ttl_reported,
      "conservation.ttl_reported"
    ),
    costUsd: Number(row.cost ?? 0),
    unpricedCount: tokenCountValue(row.unpriced, "conservation.unpriced_count"),
    eventCount: tokenCountValue(row.event_count, "conservation.event_count"),
  };
}

export function chooseConservedUsageCost(
  aggregate: EstimateTokenCostResult,
  effective: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  },
  parityEligible: boolean,
  sums: TokenEventConservationSums | undefined,
  usageTtl: { fiveM: number | null; oneH: number | null }
): EstimateTokenCostResult {
  if (!parityEligible) {
    return aggregate;
  }
  if (!sums || sums.eventCount === 0 || sums.unpricedCount > 0) {
    return aggregate;
  }
  if (
    sums.inputTokens !== effective.inputTokens ||
    sums.outputTokens !== effective.outputTokens ||
    sums.cacheReadTokens !== effective.cacheReadTokens ||
    sums.cacheWriteTokens !== effective.cacheWriteTokens
  ) {
    return aggregate;
  }
  const usageTtlReported = usageTtl.oneH !== null;
  if (usageTtlReported !== sums.ttlReportedCount > 0) {
    return aggregate;
  }
  if (
    usageTtlReported &&
    (sums.cacheWrite5mTokens !== (usageTtl.fiveM ?? 0) ||
      sums.cacheWrite1hTokens !== (usageTtl.oneH ?? 0))
  ) {
    return aggregate;
  }
  if (tokenCostsConserved(sums.costUsd, aggregate.costUsd)) {
    return aggregate;
  }
  return { ...aggregate, costUsd: sums.costUsd };
}

export async function persistImportedTokenCosts(
  tx: Prisma.TransactionClient,
  input: {
    sessionId: string;
    harness: string;
    tokenUsageObservedAt: string;
    tokenUsageModels?: string[];
    tokenEvents: PersistedTokenEventRecord[];
    tokenEventObservedAtFallback: string;
  }
): Promise<void> {
  for (const event of input.tokenEvents) {
    const observedAt = event.timestamp || input.tokenEventObservedAtFallback;
    const costInput = {
      model: event.model,
      inputTokens: event.input,
      outputTokens: event.output,
      cacheReadTokens: event.cacheRead,
      cacheWriteTokens: event.cacheWrite,
      ...(event.cacheWriteTtl
        ? { cacheWrite1hTokens: event.cacheWriteTtl.oneH }
        : {}),
      observedAt,
    };
    const estimate = estimateTokenCost(costInput);
    if (!estimate) {
      reportTokenCostPricingMiss(
        costInput,
        "imported_token_costs",
        input.sessionId
      );
    }
    await updateTokenEventCost(
      tx,
      input.sessionId,
      event,
      estimate,
      observedAt
    );
  }

  const usageRows = await selectTokenUsagePricingRows(
    tx,
    input.sessionId,
    input.tokenUsageModels
  );
  const conservationSums =
    usageRows.length > 0
      ? await selectTokenEventConservationSums(
          tx,
          input.sessionId,
          input.tokenUsageModels
        )
      : new Map<string, TokenEventConservationSums>();
  for (const row of usageRows) {
    const observedAt = row.created_at ?? input.tokenUsageObservedAt;
    const usageTtl = {
      fiveM:
        row.cache_write_5m_tokens == null
          ? null
          : tokenCountValue(
              row.cache_write_5m_tokens,
              "pricing.cache_write_5m"
            ),
      oneH:
        row.cache_write_1h_tokens == null
          ? null
          : tokenCountValue(
              row.cache_write_1h_tokens,
              "pricing.cache_write_1h"
            ),
    };
    const costInput = {
      model: row.model,
      inputTokens: tokenCountValue(row.input_tokens, "pricing.input"),
      outputTokens: tokenCountValue(row.output_tokens, "pricing.output"),
      cacheReadTokens: tokenCountValue(
        row.cache_read_tokens,
        "pricing.cache_read"
      ),
      cacheWriteTokens: tokenCountValue(
        row.cache_write_tokens,
        "pricing.cache_write"
      ),
      ...(usageTtl.oneH === null ? {} : { cacheWrite1hTokens: usageTtl.oneH }),
      observedAt,
    };
    const estimate = estimateTokenCost(costInput);
    if (!estimate) {
      reportTokenCostPricingMiss(
        costInput,
        "imported_token_costs",
        input.sessionId
      );
    }
    const conserved = estimate
      ? chooseConservedUsageCost(
          estimate,
          costInput,
          Number(row.parity_eligible) === 1,
          conservationSums.get(row.model),
          usageTtl
        )
      : estimate;
    await updateTokenUsageCost(
      tx,
      input.sessionId,
      row.model,
      conserved,
      observedAt
    );
  }

  await updateSessionCostRollup(tx, input.sessionId);
}

async function selectTokenUsagePricingRows(
  tx: Prisma.TransactionClient,
  sessionId: string,
  models?: string[]
): Promise<TokenUsagePricingRow[]> {
  const { uniqueModels, modelFilter } = buildModelFilterClause(models, 2);
  if (uniqueModels?.length === 0) {
    return [];
  }
  return tx.$queryRawUnsafe<TokenUsagePricingRow[]>(
    `SELECT
       model,
       input_tokens + baseline_input AS input_tokens,
       output_tokens + baseline_output AS output_tokens,
       cache_read_tokens + baseline_cache_read AS cache_read_tokens,
       cache_write_tokens + baseline_cache_write AS cache_write_tokens,
       cache_write_5m_tokens,
       cache_write_1h_tokens,
       created_at,
       (${TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER}) AS parity_eligible
     FROM token_usage
     WHERE session_id = $1${modelFilter}
     ORDER BY model ASC`,
    ...(uniqueModels === null ? [sessionId] : [sessionId, ...uniqueModels])
  );
}

export async function updateTokenUsageCost(
  tx: Prisma.TransactionClient,
  sessionId: string,
  model: string,
  estimate: EstimateTokenCostResult | undefined,
  observedAt: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    `UPDATE token_usage SET
       cost_usd_estimated = $1,
       cost_currency = $2,
       cost_source = $3,
       cost_observed_at = $4
     WHERE session_id = $5 AND model = $6`,
    estimate?.costUsd ?? null,
    estimate ? ModelPricingCurrency.Usd : null,
    pricingSourceForEstimate(estimate),
    estimate ? observedAt : null,
    sessionId,
    model
  );
}

export async function updateTokenEventCost(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe">,
  sessionId: string,
  event: TokenEventRecord,
  estimate: EstimateTokenCostResult | undefined,
  observedAt: string
): Promise<void> {
  const costSummary =
    event.transportId === undefined
      ? null
      : serializeTokenEventCostSummary(event, estimate?.costUsd);
  const costParams = [
    estimate?.costUsd ?? null,
    estimate?.inputCostUsd ?? null,
    estimate?.outputCostUsd ?? null,
    estimate?.cacheReadCostUsd ?? null,
    estimate?.cacheWriteCostUsd ?? null,
    estimate ? ModelPricingCurrency.Usd : null,
    pricingSourceForEstimate(estimate),
    estimate ? observedAt : null,
  ];
  if (event.transportId === undefined) {
    await tx.$executeRawUnsafe(
      TOKEN_EVENT_COST_LEGACY_UPDATE_SQL,
      ...costParams,
      sessionId,
      event.model,
      event.timestamp,
      event.input,
      event.output,
      event.cacheRead,
      event.cacheWrite,
      event.cacheWriteTtl ? event.cacheWriteTtl.fiveM : null,
      event.cacheWriteTtl ? event.cacheWriteTtl.oneH : null
    );
    return;
  }
  await tx.$executeRawUnsafe(
    TOKEN_EVENT_COST_TRANSPORT_UPDATE_SQL,
    ...costParams,
    costSummary,
    sessionId,
    event.transportId
  );
}

export async function updateSessionCostRollup(
  tx: Prisma.TransactionClient,
  sessionId: string
): Promise<void> {
  const rows = await tx.$queryRawUnsafe<
    {
      cost_usd: number | null;
      priced_rows: number;
      cost_source: string | null;
    }[]
  >(
    `SELECT
       COALESCE(SUM(cost_usd_estimated), 0) AS cost_usd,
       COUNT(cost_usd_estimated) AS priced_rows,
       ${costSourcePrecedenceSql(2)} AS cost_source
     FROM token_usage
     WHERE session_id = $1`,
    sessionId,
    ...MODEL_PRICING_SOURCE_WEAKEST_FIRST
  );
  const tokenCostUsd = Number(rows[0]?.cost_usd ?? 0);
  const pricedRows = Number(rows[0]?.priced_rows ?? 0);
  const tokenCostSource = rows[0]?.cost_source ?? null;

  const lineItemRows = await tx.$queryRawUnsafe<
    { web_search_cost_usd: number | null }[]
  >(
    `SELECT ${webSearchCostSql("metadata")} AS web_search_cost_usd
     FROM sessions
     WHERE id = $1`,
    sessionId
  );
  const webSearchCostUsd = Math.max(
    0,
    Number(lineItemRows[0]?.web_search_cost_usd ?? 0) || 0
  );

  const hasCost = pricedRows > 0 || webSearchCostUsd > 0;
  const totalCostUsd = tokenCostUsd + webSearchCostUsd;
  const costSource =
    tokenCostSource ??
    (webSearchCostUsd > 0 ? ModelPricingSource.GenaiPricesV1 : null);

  await tx.$executeRawUnsafe(
    `UPDATE sessions SET
       cost_usd_estimated = $1,
       cost_currency = $2,
       cost_source = $3
     WHERE id = $4`,
    hasCost ? totalCostUsd : null,
    hasCost ? ModelPricingCurrency.Usd : null,
    hasCost ? costSource : null,
    sessionId
  );
}

export async function updateSessionCostRollupBatch(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  options: SessionCostRollupBatchOptions = {}
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const precedenceFirstParam = 3;
  const idFirstParam =
    precedenceFirstParam + MODEL_PRICING_SOURCE_WEAKEST_FIRST.length;
  const idPlaceholders = sessionIds
    .map((_, i) => `$${i + idFirstParam}`)
    .join(", ");
  const params: unknown[] = [
    ModelPricingCurrency.Usd,
    ModelPricingSource.GenaiPricesV1,
    ...MODEL_PRICING_SOURCE_WEAKEST_FIRST,
    ...sessionIds,
  ];
  const pricedTokenUsageGuard = options.requireFullyPricedTokenUsage
    ? ` AND ${fullyPricedTokenUsageSql("agg.priced_rows", "agg.token_usage_rows")}`
    : "";
  await tx.$executeRawUnsafe(
    `UPDATE sessions
     SET
       cost_usd_estimated = CASE
         WHEN agg.priced_rows > 0 OR agg.web_search_cost_usd > 0
           THEN agg.token_cost_usd + agg.web_search_cost_usd
         ELSE NULL
       END,
       cost_currency = CASE
         WHEN agg.priced_rows > 0 OR agg.web_search_cost_usd > 0 THEN $1
         ELSE NULL
       END,
       cost_source = CASE
         WHEN agg.priced_rows > 0 OR agg.web_search_cost_usd > 0
           THEN COALESCE(
                  agg.token_cost_source,
                  CASE WHEN agg.web_search_cost_usd > 0 THEN $2 ELSE NULL END
                )
         ELSE NULL
       END
     FROM (
       SELECT
         src.id AS session_id,
         COALESCE(tok.cost_usd, 0) AS token_cost_usd,
         COALESCE(tok.priced_rows, 0) AS priced_rows,
         COALESCE(tok.token_usage_rows, 0) AS token_usage_rows,
         tok.cost_source AS token_cost_source,
         ${webSearchCostSql("src.metadata")} AS web_search_cost_usd
       FROM sessions src
       LEFT JOIN (
         SELECT
           session_id,
           COALESCE(SUM(cost_usd_estimated), 0) AS cost_usd,
           COUNT(cost_usd_estimated) AS priced_rows,
           COUNT(*) AS token_usage_rows,
           ${costSourcePrecedenceSql(precedenceFirstParam)} AS cost_source
         FROM token_usage
         WHERE session_id IN (${idPlaceholders})
         GROUP BY session_id
       ) tok ON tok.session_id = src.id
       WHERE src.id IN (${idPlaceholders})
     ) AS agg
     WHERE sessions.id = agg.session_id${pricedTokenUsageGuard}`,
    ...params
  );
}

export type SessionCostRollupBatchOptions = {
  requireFullyPricedTokenUsage?: boolean;
};

function pricingSourceForEstimate(
  estimate: EstimateTokenCostResult | undefined
): ModelPricingSource | null {
  if (!estimate) {
    return null;
  }
  return estimate.unknownModelFallbackApplied
    ? ModelPricingSource.FallbackTierV1
    : ModelPricingSource.GenaiPricesV1;
}

const TOKEN_EVENT_COST_SET_SQL = `cost_usd_estimated = $1,
       input_cost_usd_estimated = $2,
       output_cost_usd_estimated = $3,
       cache_read_cost_usd_estimated = $4,
       cache_creation_cost_usd_estimated = $5,
       cost_currency = $6,
       cost_source = $7,
       cost_observed_at = $8`;

const TOKEN_EVENT_COST_TRANSPORT_UPDATE_SQL = `UPDATE token_events SET ${TOKEN_EVENT_COST_SET_SQL},
       cost_summary = $9
     WHERE session_id = $10 AND transport_id = $11`;

const TOKEN_EVENT_COST_LEGACY_UPDATE_SQL = `UPDATE token_events SET ${TOKEN_EVENT_COST_SET_SQL}
     WHERE session_id = $9
       AND transport_id IS NULL
       AND model = $10
       AND created_at = $11
       AND input_tokens = $12
       AND output_tokens = $13
       AND cache_read_tokens = $14
       AND cache_write_tokens = $15
       AND cache_write_5m_tokens IS $16
       AND cache_write_1h_tokens IS $17`;

export function fullyPricedTokenUsageSql(
  pricedRowsExpr: string,
  tokenUsageRowsExpr: string
): string {
  return `${pricedRowsExpr} = ${tokenUsageRowsExpr}`;
}

export function sessionEstimatedCostSql(parts: {
  tokenCostUsdExpr: string;
  pricedRowsExpr: string;
  tokenUsageRowsExpr: string;
  webSearchCostUsdExpr: string;
}): string {
  return `CASE
       WHEN NOT (${fullyPricedTokenUsageSql(parts.pricedRowsExpr, parts.tokenUsageRowsExpr)}) THEN NULL
       WHEN ${parts.pricedRowsExpr} > 0 OR ${parts.webSearchCostUsdExpr} > 0
         THEN ${parts.tokenCostUsdExpr} + ${parts.webSearchCostUsdExpr}
       ELSE NULL
     END`;
}
