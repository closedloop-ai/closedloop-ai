import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenCostCompletenessReason,
  type TokenCostSummary,
} from "@repo/api/src/types/token-cost-provenance";
import { estimateTokenCost } from "../../shared/token-cost.js";
import { tokenCountValue } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  SESSION_ANALYTICS_BACKFILL_CHUNK,
  upsertSessionAnalyticsRollupBatch,
} from "./session-analytics-rollup.js";
import {
  bumpSessionsUpdatedAt,
  chunkWatermark,
} from "./session-sync-watermark.js";
import {
  CANONICAL_UTC_TIMESTAMP_GLOB_SQL,
  ISO_DATE_PREFIX_GLOB_SQL,
  SESSION_CANONICAL_LAST_ACTIVITY_AT_SQL,
  SESSION_STARTED_AT_FLOOR_SQL,
} from "./session-timestamp-form.js";
import {
  chooseConservedUsageCost,
  conservationSumsFromRow,
  TOKEN_COST_CONSERVATION_RELATIVE_EPS,
  TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY,
  type TokenEventConservationSumRow,
  type TokenEventConservationSums,
  tokenCostsConserved,
  updateSessionCostRollup,
  updateSessionCostRollupBatch,
  updateTokenEventCost,
  updateTokenUsageCost,
  webSearchCostSql,
} from "./token-cost-writes.js";
import {
  isLocallyDerivedStoredTokenCostSummary,
  parseStoredTokenCostSummary,
  parseStoredTokenSourceIdentity,
  type TokenEventRecord,
} from "./token-event-contract.js";
import {
  TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER,
  tokenUsageEventParitySourceFilter,
} from "./token-parity.js";
import { recomputeSessionLastActivityAt } from "./write-core.js";

export async function repriceUnpricedTokenUsage(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const unpriced = await prisma.client.$queryRawUnsafe<
    { session_id: string }[]
  >(
    `SELECT DISTINCT session_id FROM token_usage
      WHERE cost_usd_estimated IS NULL
         OR baseline_input > 0
         OR baseline_output > 0
         OR baseline_cache_read > 0
         OR baseline_cache_write > 0`
  );
  if (unpriced.length === 0) {
    return;
  }
  const ids = unpriced.map((row) => row.session_id);
  const now = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let repricedRows = 0;
  let repricedSessions = 0;
  for (let start = 0; start < ids.length; start += safeChunkSize) {
    const chunk = ids.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      const result = await prisma.write((client) =>
        client.$transaction((tx) =>
          repriceUnpricedTokenUsageChunk(tx, chunk, chunkNow, log)
        )
      );
      repricedRows += result.repricedRows;
      repricedSessions += result.repricedSessions;
    } catch (error) {
      log(
        `token-usage re-pricing failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(
    `token-usage re-pricing complete: repriced ${repricedRows} row(s) across ${repricedSessions} session(s)`
  );
}

async function repriceUnpricedTokenUsageChunk(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  log: (message: string) => void
): Promise<{ repricedRows: number; repricedSessions: number }> {
  if (sessionIds.length === 0) {
    return { repricedRows: 0, repricedSessions: 0 };
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await tx.$queryRawUnsafe<
    {
      session_id: string;
      model: string;
      input_tokens: unknown;
      output_tokens: unknown;
      cache_read_tokens: unknown;
      cache_write_tokens: unknown;
      cache_write_5m_tokens: unknown;
      cache_write_1h_tokens: unknown;
      created_at: string | null;
      cost_usd_estimated: number | null;
      parity_eligible: unknown;
    }[]
  >(
    `SELECT session_id, model,
            input_tokens + baseline_input AS input_tokens,
            output_tokens + baseline_output AS output_tokens,
            cache_read_tokens + baseline_cache_read AS cache_read_tokens,
            cache_write_tokens + baseline_cache_write AS cache_write_tokens,
            cache_write_5m_tokens,
            cache_write_1h_tokens,
            created_at,
            cost_usd_estimated,
            (${TOKEN_USAGE_EVENT_PARITY_SOURCE_FILTER}) AS parity_eligible
       FROM token_usage
      WHERE (
              cost_usd_estimated IS NULL
              OR baseline_input > 0
              OR baseline_output > 0
              OR baseline_cache_read > 0
              OR baseline_cache_write > 0
            )
        AND session_id IN (${placeholders})`,
    ...sessionIds
  );
  if (rows.length > 0) {
    const repricedSessionIds = [...new Set(rows.map((row) => row.session_id))];
    const eventPlaceholders = repricedSessionIds
      .map((_, i) => `$${i + 1}`)
      .join(", ");
    const unpricedEvents = await tx.$queryRawUnsafe<
      {
        session_id: string;
        transport_id: string | null;
        model: string;
        created_at: string;
        input_tokens: unknown;
        output_tokens: unknown;
        cache_read_tokens: unknown;
        cache_write_tokens: unknown;
        cache_write_5m_tokens: unknown;
        cache_write_1h_tokens: unknown;
        source_identity: unknown;
        cost_summary: unknown;
      }[]
    >(
      `SELECT session_id, transport_id, model, created_at, input_tokens, output_tokens,
              cache_read_tokens, cache_write_tokens,
              cache_write_5m_tokens, cache_write_1h_tokens,
              source_identity, cost_summary
         FROM token_events
        WHERE cost_usd_estimated IS NULL
          AND session_id IN (${eventPlaceholders})`,
      ...repricedSessionIds
    );
    for (const eventRow of unpricedEvents) {
      const record: TokenEventRecord = {
        timestamp: eventRow.created_at,
        model: eventRow.model,
        input: tokenCountValue(eventRow.input_tokens, "reprice.event.input"),
        output: tokenCountValue(eventRow.output_tokens, "reprice.event.output"),
        cacheRead: tokenCountValue(
          eventRow.cache_read_tokens,
          "reprice.event.cache_read"
        ),
        cacheWrite: tokenCountValue(
          eventRow.cache_write_tokens,
          "reprice.event.cache_write"
        ),
        ...(eventRow.transport_id === null
          ? {}
          : { transportId: eventRow.transport_id }),
        ...storedSourceIdentity(eventRow.source_identity),
        ...producerCostSummary(eventRow.cost_summary),
        ...(eventRow.cache_write_1h_tokens == null
          ? {}
          : {
              cacheWriteTtl: {
                fiveM: tokenCountValue(
                  eventRow.cache_write_5m_tokens,
                  "reprice.event.cache_write_5m"
                ),
                oneH: tokenCountValue(
                  eventRow.cache_write_1h_tokens,
                  "reprice.event.cache_write_1h"
                ),
              },
            }),
      };
      const estimate = estimateTokenCost({
        model: record.model,
        inputTokens: record.input,
        outputTokens: record.output,
        cacheReadTokens: record.cacheRead,
        cacheWriteTokens: record.cacheWrite,
        ...(record.cacheWriteTtl
          ? { cacheWrite1hTokens: record.cacheWriteTtl.oneH }
          : {}),
        observedAt: record.timestamp,
      });
      if (!estimate) {
        continue;
      }
      await updateTokenEventCost(
        tx,
        eventRow.session_id,
        record,
        estimate,
        record.timestamp
      );
    }
  }
  const eventSums =
    rows.length > 0
      ? await selectTokenEventConservationSumsBySession(tx, [
          ...new Set(rows.map((row) => row.session_id)),
        ])
      : new Map<string, TokenEventConservationSums>();
  const affected = new Set<string>();
  let repricedRows = 0;
  for (const row of rows) {
    const observedAt = row.created_at ?? now;
    const usageTtl = {
      fiveM:
        row.cache_write_5m_tokens == null
          ? null
          : tokenCountValue(
              row.cache_write_5m_tokens,
              "reprice.cache_write_5m"
            ),
      oneH:
        row.cache_write_1h_tokens == null
          ? null
          : tokenCountValue(
              row.cache_write_1h_tokens,
              "reprice.cache_write_1h"
            ),
    };
    const costInput = {
      model: row.model,
      inputTokens: tokenCountValue(row.input_tokens, "reprice.input"),
      outputTokens: tokenCountValue(row.output_tokens, "reprice.output"),
      cacheReadTokens: tokenCountValue(
        row.cache_read_tokens,
        "reprice.cache_read"
      ),
      cacheWriteTokens: tokenCountValue(
        row.cache_write_tokens,
        "reprice.cache_write"
      ),
      ...(usageTtl.oneH === null ? {} : { cacheWrite1hTokens: usageTtl.oneH }),
      observedAt,
    };
    const estimate = estimateTokenCost(costInput);
    if (!estimate) {
      continue;
    }
    const conserved = chooseConservedUsageCost(
      estimate,
      costInput,
      Number(row.parity_eligible) === 1,
      eventSums.get(conservationSumKey(row.session_id, row.model)),
      usageTtl
    );
    const storedCost =
      row.cost_usd_estimated == null ? null : Number(row.cost_usd_estimated);
    if (storedCost !== null && storedCost === conserved.costUsd) {
      continue;
    }
    await updateTokenUsageCost(
      tx,
      row.session_id,
      row.model,
      conserved,
      observedAt
    );
    affected.add(row.session_id);
    repricedRows += 1;
  }
  const repricedSessions = [...affected];
  if (repricedSessions.length > 0) {
    await updateSessionCostRollupBatch(tx, repricedSessions);
    await upsertSessionAnalyticsRollupBatch(tx, repricedSessions, now, { log });
    await bumpSessionsUpdatedAt(tx, repricedSessions, now);
  }
  return { repricedRows, repricedSessions: repricedSessions.length };
}

function producerCostSummary(
  value: unknown
): { costSummary: TokenCostSummary } | Record<string, never> {
  const summary = parseStoredTokenCostSummary(value);
  if (
    summary === undefined ||
    isLocallyDerivedStoredTokenCostSummary(value) ||
    isCanonicalLocalPartialSummary(summary)
  ) {
    return {};
  }
  return { costSummary: summary };
}

function isCanonicalLocalPartialSummary(summary: TokenCostSummary): boolean {
  return (
    summary.completeness === TokenCostCompleteness.Partial &&
    (summary.reason === TokenCostCompletenessReason.LegacyRecord ||
      summary.reason ===
        TokenCostCompletenessReason.SourceIdentityUnavailable) &&
    summary.lanes?.length === 1 &&
    summary.lanes[0]?.basis === TokenCostBasis.ApiEstimated &&
    summary.lanes[0].subtotalUsd === summary.subtotalUsd
  );
}

function storedSourceIdentity(
  value: unknown
): Pick<TokenEventRecord, "sourceIdentity"> | Record<string, never> {
  const sourceIdentity = parseStoredTokenSourceIdentity(value);
  return sourceIdentity === undefined ? {} : { sourceIdentity };
}

export async function healSessionRollupAfterTtlPremiumRemoval(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const candidates = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `WITH candidate_costs AS (
       SELECT
         s.id AS id,
         s.cost_usd_estimated AS stored_cost_usd,
         CASE
           WHEN COALESCE(tok.priced_rows, 0) > 0
             OR ${webSearchCostSql("s.metadata")} > 0
             THEN COALESCE(tok.token_cost_usd, 0) + ${webSearchCostSql("s.metadata")}
           ELSE NULL
         END AS recomputed_cost_usd
       FROM sessions s
       LEFT JOIN (
         SELECT
           session_id,
           COALESCE(SUM(cost_usd_estimated), 0) AS token_cost_usd,
           COUNT(cost_usd_estimated) AS priced_rows
         FROM token_usage
         GROUP BY session_id
       ) tok ON tok.session_id = s.id
       WHERE s.cost_usd_estimated IS NOT NULL
         AND json_valid(s.metadata)
         AND CAST(COALESCE(json_extract(s.metadata, '$.usageExtras.cache_creation.ephemeral_1h_input_tokens'), 0) AS REAL) > 0
     )
     SELECT id FROM candidate_costs
     WHERE recomputed_cost_usd IS NULL
        OR ABS(recomputed_cost_usd - stored_cost_usd) >
           ${TOKEN_COST_CONSERVATION_RELATIVE_EPS} *
           MAX(1, ABS(recomputed_cost_usd), ABS(stored_cost_usd))`
  );
  if (candidates.length === 0) {
    return;
  }
  const ids = candidates.map((row) => row.id);
  const now = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healedSessions = 0;
  let failedChunks = 0;
  for (let start = 0; start < ids.length; start += safeChunkSize) {
    const chunk = ids.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      const changed = await prisma.write((client) =>
        client.$transaction((tx) =>
          healSessionRollupAfterTtlPremiumRemovalChunk(tx, chunk, chunkNow, log)
        )
      );
      healedSessions += changed;
    } catch (error) {
      failedChunks += 1;
      log(
        `ttl-premium-removal rollup heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (healedSessions > 0 || failedChunks > 0) {
    log(
      `ttl-premium-removal rollup heal: recomputed ${healedSessions} session(s) of ${ids.length} candidate(s)` +
        (failedChunks > 0 ? ` (${failedChunks} chunk(s) failed)` : "")
    );
  }
}

async function healSessionRollupAfterTtlPremiumRemovalChunk(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  log: (message: string) => void
): Promise<number> {
  if (sessionIds.length === 0) {
    return 0;
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  const readCosts = async (): Promise<Map<string, number | null>> => {
    const rows = await tx.$queryRawUnsafe<
      { id: string; cost_usd_estimated: number | null }[]
    >(
      `SELECT id, cost_usd_estimated FROM sessions WHERE id IN (${placeholders})`,
      ...sessionIds
    );
    return new Map(rows.map((row) => [row.id, row.cost_usd_estimated]));
  };
  const before = await readCosts();
  await updateSessionCostRollupBatch(tx, sessionIds);
  await upsertSessionAnalyticsRollupBatch(tx, sessionIds, now, { log });
  const after = await readCosts();
  const changed = sessionIds.filter((id) => {
    const a = before.get(id) ?? null;
    const b = after.get(id) ?? null;
    return a === null ? b !== null : b === null || !tokenCostsConserved(a, b);
  });
  if (changed.length > 0) {
    await bumpSessionsUpdatedAt(tx, changed, now);
  }
  return changed.length;
}

export async function healCacheCostSplit(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const unhealed = await prisma.client.$queryRawUnsafe<
    { session_id: string }[]
  >(
    `SELECT DISTINCT session_id FROM token_events
     WHERE cost_usd_estimated IS NOT NULL
       AND (cache_read_tokens > 0 OR cache_write_tokens > 0)
       AND cache_creation_cost_usd_estimated IS NULL`
  );
  if (unhealed.length === 0) {
    return;
  }
  const ids = unhealed.map((row) => row.session_id);
  const now = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healedRows = 0;
  let healedSessions = 0;
  let failedChunks = 0;
  for (let start = 0; start < ids.length; start += safeChunkSize) {
    const chunk = ids.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      const count = await prisma.write((client) =>
        client.$transaction((tx) =>
          healCacheCostSplitChunk(tx, chunk, chunkNow, log)
        )
      );
      healedRows += count;
      if (count > 0) {
        healedSessions += chunk.length;
      }
    } catch (error) {
      failedChunks += 1;
      log(
        `cache-cost-split heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (healedRows > 0 || failedChunks > 0) {
    log(
      `cache-cost-split heal: re-split ${healedRows} row(s) across ${healedSessions} session(s)` +
        (failedChunks > 0 ? ` (${failedChunks} chunk(s) failed)` : "")
    );
  }
}

async function healCacheCostSplitChunk(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  log: (message: string) => void
): Promise<number> {
  if (sessionIds.length === 0) {
    return 0;
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await tx.$queryRawUnsafe<
    {
      session_id: string;
      model: string;
      created_at: string;
      input_tokens: unknown;
      output_tokens: unknown;
      cache_read_tokens: unknown;
      cache_write_tokens: unknown;
      cache_write_5m_tokens: unknown;
      cache_write_1h_tokens: unknown;
    }[]
  >(
    `SELECT session_id, model, created_at, input_tokens, output_tokens,
            cache_read_tokens, cache_write_tokens,
            cache_write_5m_tokens, cache_write_1h_tokens
       FROM token_events
      WHERE cost_usd_estimated IS NOT NULL
        AND (cache_read_tokens > 0 OR cache_write_tokens > 0)
        AND cache_creation_cost_usd_estimated IS NULL
        AND session_id IN (${placeholders})`,
    ...sessionIds
  );
  let healed = 0;
  const affected = new Set<string>();
  for (const row of rows) {
    const inputTokens = tokenCountValue(row.input_tokens, "heal.input");
    const outputTokens = tokenCountValue(row.output_tokens, "heal.output");
    const cacheReadTokens = tokenCountValue(
      row.cache_read_tokens,
      "heal.cache_read"
    );
    const cacheWriteTokens = tokenCountValue(
      row.cache_write_tokens,
      "heal.cache_write"
    );
    const oneHourTokens =
      row.cache_write_1h_tokens == null
        ? null
        : tokenCountValue(row.cache_write_1h_tokens, "heal.cache_write_1h");
    const fiveMinuteTokens =
      row.cache_write_5m_tokens == null
        ? null
        : tokenCountValue(row.cache_write_5m_tokens, "heal.cache_write_5m");
    const estimate = estimateTokenCost({
      model: row.model,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      ...(oneHourTokens === null ? {} : { cacheWrite1hTokens: oneHourTokens }),
      observedAt: row.created_at,
    });
    if (!estimate) {
      continue;
    }
    await tx.$executeRawUnsafe(
      `UPDATE token_events SET
         input_cost_usd_estimated = $1,
         cache_read_cost_usd_estimated = $2,
         cache_creation_cost_usd_estimated = $3
       WHERE session_id = $4
         AND model = $5
         AND created_at = $6
         AND input_tokens = $7
         AND output_tokens = $8
         AND cache_read_tokens = $9
         AND cache_write_tokens = $10
         AND cache_write_5m_tokens IS $11
         AND cache_write_1h_tokens IS $12`,
      estimate.inputCostUsd,
      estimate.cacheReadCostUsd,
      estimate.cacheWriteCostUsd,
      row.session_id,
      row.model,
      row.created_at,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      fiveMinuteTokens,
      oneHourTokens
    );
    affected.add(row.session_id);
    healed += 1;
  }
  if (affected.size > 0) {
    await upsertSessionAnalyticsRollupBatch(tx, [...affected], now, { log });
    await bumpSessionsUpdatedAt(tx, [...affected], now);
  }
  return healed;
}

export async function healTokenUsageEventConservation(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const divergent = await prisma.client.$queryRawUnsafe<
    { session_id: string }[]
  >(
    `SELECT DISTINCT u.session_id
       FROM token_usage u
       JOIN (${TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY}) e
         ON e.session_id = u.session_id AND e.model = u.model
      WHERE ${tokenUsageEventParitySourceFilter("u")}
        AND ${TOKEN_USAGE_EVENT_CONSERVATION_QUALIFIES}`
  );
  if (divergent.length === 0) {
    return;
  }
  const ids = divergent.map((row) => row.session_id);
  const now = new Date().toISOString();
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healedRows = 0;
  let healedSessions = 0;
  let failedChunks = 0;
  for (let start = 0; start < ids.length; start += safeChunkSize) {
    const chunk = ids.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      const result = await prisma.write((client) =>
        client.$transaction((tx) =>
          healTokenUsageEventConservationChunk(tx, chunk, chunkNow, log)
        )
      );
      healedRows += result.healedRows;
      healedSessions += result.healedSessions;
    } catch (error) {
      failedChunks += 1;
      log(
        `token-usage cost-conservation heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (healedRows > 0 || failedChunks > 0) {
    log(
      `token-usage cost-conservation heal: conserved ${healedRows} row(s) across ${healedSessions} session(s)` +
        (failedChunks > 0 ? ` (${failedChunks} chunk(s) failed)` : "")
    );
  }
}

async function healTokenUsageEventConservationChunk(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  log: (message: string) => void
): Promise<{ healedRows: number; healedSessions: number }> {
  if (sessionIds.length === 0) {
    return { healedRows: 0, healedSessions: 0 };
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await tx.$queryRawUnsafe<
    { session_id: string; model: string; event_cost: number }[]
  >(
    `SELECT u.session_id, u.model, e.cost AS event_cost
       FROM token_usage u
       JOIN (${TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY}) e
         ON e.session_id = u.session_id AND e.model = u.model
      WHERE ${tokenUsageEventParitySourceFilter("u")}
        AND ${TOKEN_USAGE_EVENT_CONSERVATION_QUALIFIES}
        AND u.session_id IN (${placeholders})`,
    ...sessionIds
  );
  const affected = new Set<string>();
  for (const row of rows) {
    await tx.$executeRawUnsafe(
      `UPDATE token_usage SET
         cost_usd_estimated = $1,
         cost_observed_at = $2
       WHERE session_id = $3 AND model = $4`,
      Number(row.event_cost),
      now,
      row.session_id,
      row.model
    );
    affected.add(row.session_id);
  }
  const healedSessions = [...affected];
  if (healedSessions.length > 0) {
    for (const sessionId of healedSessions) {
      await updateSessionCostRollup(tx, sessionId);
    }
    await upsertSessionAnalyticsRollupBatch(tx, healedSessions, now, { log });
    await bumpSessionsUpdatedAt(tx, healedSessions, now);
  }
  return { healedRows: rows.length, healedSessions: healedSessions.length };
}

export type SessionLastActivityFloorHealResult = {
  healed: number;
  failedChunks: number;
};

export async function healSessionLastActivityAtFloor(
  prisma: DesktopPrisma,
  now: string,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<SessionLastActivityFloorHealResult> {
  const violating = await prisma.client.$queryRawUnsafe<
    { id: string; status: string }[]
  >(
    `SELECT id, status
       FROM sessions
      WHERE (
              last_activity_at < ${SESSION_STARTED_AT_FLOOR_SQL}
              AND started_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
              AND last_activity_at GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
            )
         OR (
              (
                started_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                OR last_activity_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                OR EXISTS (
                     SELECT 1 FROM events e
                      WHERE e.session_id = sessions.id
                        AND e.created_at GLOB ${ISO_DATE_PREFIX_GLOB_SQL}
                        AND e.created_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
                   )
              )
              AND COALESCE(${SESSION_CANONICAL_LAST_ACTIVITY_AT_SQL}, last_activity_at)
                  IS NOT last_activity_at
            )`
  );
  if (violating.length === 0) {
    return { healed: 0, failedChunks: 0 };
  }
  const safeChunkSize = Math.max(1, Math.floor(chunkSize));
  let healed = 0;
  let failedChunks = 0;
  for (let start = 0; start < violating.length; start += safeChunkSize) {
    const chunk = violating.slice(start, start + safeChunkSize);
    const chunkNow = chunkWatermark(now, start / safeChunkSize);
    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          for (const row of chunk) {
            await recomputeSessionLastActivityAt(tx, row.id);
          }
          const bumpIds = chunk
            .filter((row) => row.status !== SESSION_STATUS.ACTIVE)
            .map((row) => row.id);
          if (bumpIds.length > 0) {
            await bumpSessionsUpdatedAt(tx, bumpIds, chunkNow);
          }
        })
      );
      healed += chunk.length;
    } catch (error) {
      failedChunks += 1;
      log(
        `last-activity floor heal failed for chunk [${start}, ${start + chunk.length}): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (failedChunks > 0) {
    log(
      `last-activity floor heal: ${failedChunks} chunk(s) failed, will retry next boot`
    );
  }
  return { healed, failedChunks };
}

const TOKEN_USAGE_EVENT_CONSERVATION_QUALIFIES = `u.cost_usd_estimated IS NOT NULL
    AND e.unpriced = 0
    AND e.i = u.input_tokens + u.baseline_input
    AND e.o = u.output_tokens + u.baseline_output
    AND e.cr = u.cache_read_tokens + u.baseline_cache_read
    AND e.cw = u.cache_write_tokens + u.baseline_cache_write
    AND ((u.cache_write_1h_tokens IS NULL AND e.ttl_reported = 0)
      OR (u.cache_write_1h_tokens IS NOT NULL
        AND e.ttl_reported > 0
        AND e.cw5m = COALESCE(u.cache_write_5m_tokens, 0)
        AND e.cw1h = COALESCE(u.cache_write_1h_tokens, 0)))
    AND ABS(e.cost - u.cost_usd_estimated) > ${TOKEN_COST_CONSERVATION_RELATIVE_EPS} * MAX(1, ABS(e.cost), ABS(u.cost_usd_estimated))`;

function conservationSumKey(sessionId: string, model: string): string {
  return `${sessionId}\u0000${model}`;
}

async function selectTokenEventConservationSumsBySession(
  tx: Prisma.TransactionClient,
  sessionIds: string[]
): Promise<Map<string, TokenEventConservationSums>> {
  if (sessionIds.length === 0) {
    return new Map();
  }
  const placeholders = sessionIds.map((_, i) => `$${i + 1}`).join(", ");
  const rows = await tx.$queryRawUnsafe<TokenEventConservationSumRow[]>(
    `SELECT session_id, model, i, o, cr, cw, cw5m, cw1h, ttl_reported, cost, unpriced, event_count
       FROM (${TOKEN_EVENT_CONSERVATION_SUMS_SUBQUERY})
      WHERE session_id IN (${placeholders})`,
    ...sessionIds
  );
  return new Map(
    rows.map((row) => [
      conservationSumKey(row.session_id ?? "", row.model),
      conservationSumsFromRow(row),
    ])
  );
}

export async function runCostRollupHealPasses(
  prisma: DesktopPrisma,
  log: (message: string) => void
): Promise<void> {
  await repriceUnpricedTokenUsage(prisma, log).catch(() => undefined);
  await healCacheCostSplit(prisma, log).catch(() => undefined);
  await healTokenUsageEventConservation(prisma, log).catch(() => undefined);
  await healSessionRollupAfterTtlPremiumRemoval(prisma, log).catch(
    () => undefined
  );
}
