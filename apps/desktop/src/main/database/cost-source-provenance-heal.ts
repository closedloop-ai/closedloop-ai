import { estimateTokenCost } from "../../shared/token-cost.js";
import {
  MODEL_PRICING_SOURCE_WEAKEST_FIRST,
  ModelPricingSource,
} from "../model-pricing/model-pricing-fixture.js";
import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  costSourcePrecedenceSql,
  updateSessionCostRollupBatch,
} from "./token-cost-writes.js";

const PROBE_COUNTS = {
  inputTokens: 1000,
  outputTokens: 1000,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
} as const;

const SESSION_ROLLUP_CHUNK = 200;

const RESTAMP_MODEL_CHUNK = EVENT_INSERT_PARAM_CAP - 2;

export async function healFallbackCostSourceStamps(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ROLLUP_CHUNK
): Promise<void> {
  const { fallbackModels, membershipDriftModels } =
    await classifyStampedModels(prisma);
  reportPriceTableMembershipDrift(membershipDriftModels, log);
  const restamped = await restampFallbackPricedRows(prisma, fallbackModels);
  const rerolled = await rerollDisagreeingSessions(prisma, log, chunkSize);
  if (restamped === 0 && rerolled === 0) {
    return;
  }
  log(
    `cost-source-provenance-heal: re-stamped ${restamped} fallback-priced model(s), re-rolled ${rerolled} session(s)`
  );
}

type StampedModelRow = {
  model: string;
  library_rows: unknown;
  fallback_rows: unknown;
};

async function classifyStampedModels(prisma: DesktopPrisma): Promise<{
  fallbackModels: string[];
  membershipDriftModels: string[];
}> {
  const stamped = await prisma.read((reader) =>
    reader.$queryRawUnsafe<StampedModelRow[]>(
      `SELECT model,
              MAX(CASE WHEN cost_source = $1 THEN 1 ELSE 0 END) AS library_rows,
              MAX(CASE WHEN cost_source = $2 THEN 1 ELSE 0 END) AS fallback_rows
         FROM token_usage
        WHERE cost_source IN ($1, $2)
        GROUP BY model`,
      ModelPricingSource.GenaiPricesV1,
      ModelPricingSource.FallbackTierV1
    )
  );
  const fallbackModels: string[] = [];
  const membershipDriftModels: string[] = [];
  for (const row of stamped) {
    if (row.model.length === 0) {
      continue;
    }
    const fallbackPriced = isFallbackPriced(row.model);
    if (fallbackPriced && Number(row.library_rows) === 1) {
      fallbackModels.push(row.model);
    }
    if (!fallbackPriced && Number(row.fallback_rows) === 1) {
      membershipDriftModels.push(row.model);
    }
  }
  return { fallbackModels, membershipDriftModels };
}

function reportPriceTableMembershipDrift(
  models: string[],
  log: (message: string) => void
): void {
  if (models.length === 0) {
    return;
  }
  log(
    `cost-source-provenance-heal: price-table membership moved for ${models.length} model(s) (${models.join(", ")}); their genai_prices_v1 rows are left as written — writer-era provenance is not recorded and is not inferable from the current table`
  );
}

async function restampFallbackPricedRows(
  prisma: DesktopPrisma,
  fallbackModels: string[]
): Promise<number> {
  for (
    let start = 0;
    start < fallbackModels.length;
    start += RESTAMP_MODEL_CHUNK
  ) {
    const chunk = fallbackModels.slice(start, start + RESTAMP_MODEL_CHUNK);
    const placeholders = chunk.map((_, index) => `$${index + 3}`).join(", ");
    await prisma.write((writer) =>
      writer.$transaction(async (tx) => {
        for (const table of ["token_usage", "token_events"]) {
          await tx.$executeRawUnsafe(
            `UPDATE ${table} SET cost_source = $1
              WHERE cost_source = $2 AND model IN (${placeholders})`,
            ModelPricingSource.FallbackTierV1,
            ModelPricingSource.GenaiPricesV1,
            ...chunk
          );
        }
      })
    );
  }
  return fallbackModels.length;
}

async function rerollDisagreeingSessions(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number
): Promise<number> {
  const disagreeing = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ id: string }[]>(
      `SELECT src.id AS id
         FROM sessions src
         JOIN (
           SELECT session_id, ${costSourcePrecedenceSql(1)} AS cost_source
             FROM token_usage
            GROUP BY session_id
         ) tok ON tok.session_id = src.id
        WHERE tok.cost_source IS NOT NULL
          AND COALESCE(src.cost_source, '') != tok.cost_source`,
      ...MODEL_PRICING_SOURCE_WEAKEST_FIRST
    )
  );
  const ids = disagreeing.map((row) => row.id);
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let rerolled = 0;
  for (let start = 0; start < ids.length; start += safeChunkSize) {
    const chunk = ids.slice(start, start + safeChunkSize);
    try {
      await prisma.write((writer) =>
        writer.$transaction((tx) => updateSessionCostRollupBatch(tx, chunk))
      );
      rerolled += chunk.length;
    } catch (error) {
      log(
        `cost-source-provenance-heal: session re-roll failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return rerolled;
}

function isFallbackPriced(model: string): boolean {
  const estimate = estimateTokenCost({ model, ...PROBE_COUNTS });
  return estimate?.unknownModelFallbackApplied === true;
}
