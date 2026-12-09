import type { DesktopPrisma } from "./prisma-client.js";
import {
  chunkSessionIdsByMetadataBudget,
  SESSION_ANALYTICS_BACKFILL_CHUNK,
  SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
  upsertSessionAnalyticsRollupBatch,
} from "./session-analytics-rollup.js";
import {
  headlessMetadataSql,
  transcriptAssistantTurnsSql,
} from "./session-analytics-sql.js";
import {
  bumpSessionsUpdatedAt,
  chunkWatermark,
} from "./session-sync-watermark.js";
import {
  sessionEstimatedCostSql,
  webSearchCostSql,
} from "./token-cost-writes.js";
import {
  deriveSessionTurnBuckets,
  rebuildSessionTurnBuckets,
} from "./turn-buckets.js";

export async function backfillSessionTurnBuckets(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const rows = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id FROM sessions s
     WHERE s.metadata IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM session_turn_bucket b WHERE b.session_id = s.id
       )`
  );
  if (rows.length === 0) {
    return;
  }
  const ids = rows.map((r) => r.id);
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const chunk of chunks) {
    try {
      await prisma.write((client) =>
        client.$transaction((tx) => rebuildSessionTurnBuckets(tx, chunk))
      );
      done += chunk.length;
    } catch (error) {
      log(
        `session-turn-bucket backfill failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(`session-turn-bucket backfill complete: ${done}/${ids.length}`);
}

export async function recomputeHeadlessTurnBuckets(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const stale = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT DISTINCT s.id
       FROM sessions s
       JOIN session_turn_bucket b ON b.session_id = s.id
      WHERE b.turn_kind = 'human'
        AND ${headlessMetadataSql("s.metadata")}`
  );
  if (stale.length === 0) {
    return;
  }
  const ids = stale.map((r) => r.id);
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const chunk of chunks) {
    try {
      await prisma.write((client) =>
        client.$transaction((tx) => rebuildSessionTurnBuckets(tx, chunk))
      );
      done += chunk.length;
    } catch (error) {
      log(
        `headless turn-bucket recompute failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(
    `headless turn-bucket recompute complete (FEA-3266): ${done}/${ids.length}`
  );
}

export async function backfillSessionAnalytics(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const missing = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id FROM sessions s
     LEFT JOIN session_analytics sa ON sa.session_id = s.id
     WHERE sa.session_id IS NULL`
  );
  if (missing.length === 0) {
    return;
  }
  const ids = missing.map((row) => row.id);
  const now = new Date().toISOString();
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const chunk of chunks) {
    try {
      await prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollupBatch(tx, chunk, now, { log })
        )
      );
      done += chunk.length;
    } catch (error) {
      log(
        `session-analytics backfill failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(`session-analytics backfill complete: ${done}/${ids.length}`);
}

export async function recomputeHeadlessSessionAnalytics(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const stale = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id FROM sessions s
     JOIN session_analytics sa ON sa.session_id = s.id
     WHERE sa.is_human = 1
       AND ${headlessMetadataSql("s.metadata")}`
  );
  if (stale.length === 0) {
    return;
  }
  const ids = stale.map((row) => row.id);
  const now = new Date().toISOString();
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const [chunkIndex, chunk] of chunks.entries()) {
    const chunkNow = chunkWatermark(now, chunkIndex);
    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          await upsertSessionAnalyticsRollupBatch(tx, chunk, chunkNow, { log });
          await bumpSessionsUpdatedAt(tx, chunk, chunkNow);
        })
      );
      done += chunk.length;
    } catch (error) {
      log(
        `headless session-analytics recompute failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(
    `headless session-analytics recompute complete (FEA-2870): ${done}/${ids.length}`
  );
}

export async function recomputeImportedAgentTurnAnalytics(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const transcriptTurns = transcriptAssistantTurnsSql("s.metadata");
  const stale = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id FROM sessions s
     JOIN session_analytics sa ON sa.session_id = s.id
     WHERE ${transcriptTurns} IS NOT NULL
       AND sa.agent_turns != ${transcriptTurns}`
  );
  if (stale.length === 0) {
    return;
  }
  const ids = stale.map((row) => row.id);
  const now = new Date().toISOString();
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const [chunkIndex, chunk] of chunks.entries()) {
    const chunkNow = chunkWatermark(now, chunkIndex);
    try {
      await prisma.write((client) =>
        client.$transaction(async (tx) => {
          await upsertSessionAnalyticsRollupBatch(tx, chunk, chunkNow, { log });
          await bumpSessionsUpdatedAt(tx, chunk, chunkNow);
        })
      );
      done += chunk.length;
    } catch (error) {
      log(
        `imported agent-turn recompute failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(
    `imported agent-turn recompute complete (FEA-3226): ${done}/${ids.length}`
  );
}

export async function recomputeLegacySessionAnalyticsCost(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const derivedCost = sessionEstimatedCostSql({
    pricedRowsExpr: "COALESCE(tok.priced_rows, 0)",
    tokenCostUsdExpr: "COALESCE(tok.est_cost, 0)",
    tokenUsageRowsExpr: "COALESCE(tok.token_usage_rows, 0)",
    webSearchCostUsdExpr: webSearchCostSql("s.metadata"),
  });
  const stale = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id FROM sessions s
     JOIN session_analytics sa ON sa.session_id = s.id
     LEFT JOIN (
       SELECT
         session_id,
         COALESCE(SUM(cost_usd_estimated), 0) AS est_cost,
         COUNT(cost_usd_estimated) AS priced_rows,
         COUNT(*) AS token_usage_rows
       FROM token_usage GROUP BY session_id
     ) tok ON tok.session_id = s.id
     WHERE sa.est_cost IS NOT NULL
       AND (${derivedCost}) IS NULL`
  );
  if (stale.length === 0) {
    return;
  }
  const ids = stale.map((row) => row.id);
  const now = new Date().toISOString();
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    ids,
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  for (const chunk of chunks) {
    try {
      await prisma.write((client) =>
        client.$transaction((tx) =>
          upsertSessionAnalyticsRollupBatch(tx, chunk, now, { log })
        )
      );
      done += chunk.length;
    } catch (error) {
      log(
        `legacy analytics cost recompute failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  log(
    `legacy analytics cost recompute complete (ISS-7820): ${done}/${ids.length}`
  );
}

export async function recomputeLegacyMessageAgentTurnBuckets(
  prisma: DesktopPrisma,
  log: (message: string) => void,
  chunkSize: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<void> {
  const candidates = await prisma.client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT s.id
       FROM sessions s
      WHERE CASE
              WHEN s.metadata IS NULL OR json_valid(s.metadata) = 0 THEN 0
              WHEN json_type(s.metadata, '$.messages') IS NOT 'array' THEN 0
              ELSE json_array_length(s.metadata, '$.messages') > 0
            END
        AND NOT EXISTS (
          SELECT 1 FROM token_events te WHERE te.session_id = s.id
        )`
  );
  if (candidates.length === 0) {
    return;
  }
  const chunks = await chunkSessionIdsByMetadataBudget(
    prisma,
    candidates.map((row) => row.id),
    SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
    Math.max(1, Math.floor(chunkSize))
  );
  let done = 0;
  let qualified = 0;
  for (const chunk of chunks) {
    try {
      const placeholders = chunk.map((_, i) => `$${i + 1}`).join(", ");
      const rows = await prisma.client.$queryRawUnsafe<
        { id: string; metadata: string | null }[]
      >(
        `SELECT id, metadata FROM sessions WHERE id IN (${placeholders})`,
        ...chunk
      );
      const storedRows = await prisma.client.$queryRawUnsafe<
        {
          session_id: string;
          ts: string;
          turn_kind: string;
          turn_count: number | bigint;
        }[]
      >(
        `SELECT session_id, ts, turn_kind, turn_count
           FROM session_turn_bucket
          WHERE session_id IN (${placeholders})`,
        ...chunk
      );
      const storedBySession = new Map<string, TurnBucketShape[]>();
      for (const stored of storedRows) {
        const list = storedBySession.get(stored.session_id) ?? [];
        list.push({
          ts: stored.ts,
          turnKind: stored.turn_kind,
          turnCount: Number(stored.turn_count),
        });
        storedBySession.set(stored.session_id, list);
      }
      const ids = rows
        .filter((row) => {
          const derived = deriveSessionTurnBuckets(row.id, row.metadata, false);
          if (derived.length === 0) {
            return false;
          }
          return (
            turnBucketFingerprint(derived) !==
            turnBucketFingerprint(storedBySession.get(row.id) ?? [])
          );
        })
        .map((row) => row.id);
      qualified += ids.length;
      if (ids.length === 0) {
        continue;
      }
      await prisma.write((client) =>
        client.$transaction((tx) => rebuildSessionTurnBuckets(tx, ids))
      );
      done += ids.length;
    } catch (error) {
      log(
        `legacy-message agent turn-bucket recompute failed for ${chunk.length} session(s): ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  if (qualified > 0) {
    log(
      `legacy-message agent turn-bucket recompute complete (ISS-8259/ISS-8398): ${done}/${qualified}`
    );
  }
}

type TurnBucketShape = {
  ts: string;
  turnKind: string;
  turnCount: number;
};

function turnBucketFingerprint(rows: TurnBucketShape[]): string {
  return rows
    .map((row) => `${row.ts}\0${row.turnKind}\0${row.turnCount}`)
    .sort()
    .join("\u0001");
}
