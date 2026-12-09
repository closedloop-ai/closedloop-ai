import { ensureStoredAgentComponentInvocations } from "./component-invocations.js";
import { rebuildAgentComponentSessionUsageFromInvocations } from "./component-session-usage-rollup.js";
import { toolInvocationPredicate } from "./db-helpers.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { packIdsByMetadataBudget } from "./session-analytics-chunking.js";
import {
  headlessMetadataSql,
  transcriptAssistantTurnsSql,
  transcriptHumanTurnsSql,
} from "./session-analytics-sql.js";
import { storedUtcDaySql } from "./session-timestamp-form.js";
import {
  sessionEstimatedCostSql,
  updateSessionCostRollupBatch,
  webSearchCostSql,
} from "./token-cost-writes.js";
import { rebuildSessionTurnBuckets } from "./turn-buckets.js";

const SESSION_ANALYTICS_HUMAN_TURN_THRESHOLD = 2;

export async function upsertSessionAnalyticsRollup(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string,
  options: SessionAnalyticsRollupOptions
): Promise<void> {
  await upsertSessionAnalyticsRollupBatch(tx, [sessionId], now, options);
}

export const SESSION_ANALYTICS_BACKFILL_CHUNK = 25;

export const SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES = 8 * 1024 * 1024;

export async function chunkSessionIdsByMetadataBudget(
  prisma: DesktopPrisma,
  ids: string[],
  maxBytes: number = SESSION_ANALYTICS_ROLLUP_METADATA_BUDGET_BYTES,
  maxCount: number = SESSION_ANALYTICS_BACKFILL_CHUNK
): Promise<string[][]> {
  const LOOKUP_BATCH = 500;
  const sizeById = new Map<string, number>();
  for (let i = 0; i < ids.length; i += LOOKUP_BATCH) {
    const batch = ids.slice(i, i + LOOKUP_BATCH);
    const placeholders = batch.map((_, j) => `$${j + 1}`).join(", ");
    const rows = await prisma.client.$queryRawUnsafe<
      { id: string; n: number | bigint }[]
    >(
      `SELECT id, COALESCE(length(CAST(metadata AS BLOB)), 0) AS n FROM sessions WHERE id IN (${placeholders})`,
      ...batch
    );
    for (const row of rows) {
      sizeById.set(row.id, Number(row.n));
    }
  }
  const idBytes = ids.map((id) => ({ id, bytes: sizeById.get(id) ?? 0 }));
  return packIdsByMetadataBudget(idBytes, maxBytes, maxCount);
}

export async function upsertSessionAnalyticsRollupBatch(
  tx: Prisma.TransactionClient,
  sessionIds: string[],
  now: string,
  options: SessionAnalyticsRollupOptions
): Promise<void> {
  if (sessionIds.length === 0) {
    return;
  }
  const t = SESSION_ANALYTICS_HUMAN_TURN_THRESHOLD;
  const analyticsIdPlaceholders = sessionIds
    .map((_, i) => `$${i + 2}`)
    .join(", ");
  const analyticsParams: unknown[] = [now, ...sessionIds];
  await tx.$executeRawUnsafe(
    `INSERT OR REPLACE INTO session_analytics (
       session_id, started_at, started_day, status, harness,
       human_turns, agent_turns, is_human, event_count, tool_invocations, error_events,
       input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, est_cost,
       runtime_ms, updated_at
     )
     SELECT
       s.id,
       s.started_at,
       ${storedUtcDaySql("s.started_at")},
       s.status,
       s.harness,
       COALESCE(s.transcript_human_turns, ht.human_turns, 0),
       -- ISS-7737: this row stores agent_turns and the four token counters side
       -- by side, and they DO NOT share a population. agent_turns is the parent
       -- transcript's own assistant-turn count (see the ISS-5395 note on
       -- transcript_assistant_turns below); the tok.* columns sum token_usage,
       -- which the collector folded across every subagent transcript. Session
       -- 795c67ae stores 1,016 here against a rollup spanning 38,844 billable
       -- round-trips (38,871 dedup keys less 27 synthetic turns, which
       -- claude-usage.ts never bills), so cache_read / agent_turns reads 7.87M
       -- against a true 205,805 per round-trip, and the row looks
       -- like corrupt data. It is not: re-deriving that session from its raw
       -- transcripts reproduced all four counters exactly (8,260,678,836
       -- tokens). Only the denominator was wrong, and the folded round-trip
       -- count this row would need for a per-turn figure is not stored here.
       -- Contract test for THIS row:
       -- apps/desktop/test/session-analytics-population-split.test.ts, which
       -- imports a delegating transcript and reads the stored agent_turns and
       -- token columns back off session_analytics. The parser boundary the two
       -- populations originate at is pinned separately by
       -- apps/desktop/test/claude-turn-rollup-coherence.test.ts, which stops at
       -- parseSessionFile() and reaches neither this SQL nor token_usage.
       COALESCE(s.transcript_assistant_turns, ev.agent_turns, 0),
       CASE
         WHEN ${headlessMetadataSql("s.metadata")} THEN 0
         WHEN COALESCE(s.transcript_human_turns, ht.human_turns, 0) >= ${t} THEN 1
         ELSE 0
       END,
       COALESCE(ev.event_count, 0),
       COALESCE(ev.tool_invocations, 0),
       COALESCE(ev.error_events, 0),
       COALESCE(tok.input_tokens, 0),
       COALESCE(tok.output_tokens, 0),
       COALESCE(tok.cache_read_tokens, 0),
       COALESCE(tok.cache_write_tokens, 0),
       -- PRD-538: est_cost is the session TOTAL, so it must include the
       -- per-request web-search line item — kept OUT of token_usage on purpose,
       -- so tok.est_cost alone undercounts every web-search session. Read the
       -- SAME single source updateSessionCostRollup prices (the persisted
       -- $.usageExtras.web_search_requests count) and add it exactly once here.
       -- No double-count: web-search cost never lives in a token_usage row, so
       -- tok.est_cost and this term are disjoint. json_extract returns NULL when
       -- the field is absent (no web search), coalescing to +0.
       --
       -- FEA-3419: the FEA-3636 session-level 1h TTL premium term is GONE — the
       -- premium is now baked into per-event and per-model costs by
       -- estimateTokenCost (cacheWrite1hTokens), so tok.est_cost already
       -- carries it; a rollup-level term would double-count.
       --
       -- ISS-7820: the column is NULLABLE, and this CASE is the reason. It used
       -- to be NOT NULL DEFAULT 0, so an unpriced or partly-priced window had
       -- nowhere to put "unknown" and reported a confident number instead — the
       -- web-search line item ALONE, or a SUM that silently skipped its NULLs.
       -- The shared sessionEstimatedCostSql is the SAME expression
       -- sessions.cost_usd_estimated is computed from, so the two stored totals
       -- now agree on what unknown means as well as on what web search costs.
       ${sessionEstimatedCostSql({
         tokenCostUsdExpr: "COALESCE(tok.est_cost, 0)",
         pricedRowsExpr: "COALESCE(tok.priced_rows, 0)",
         tokenUsageRowsExpr: "COALESCE(tok.token_usage_rows, 0)",
         webSearchCostUsdExpr: webSearchCostSql("s.metadata"),
       })},
       CASE
         WHEN s.started_at IS NOT NULL AND s.ended_at IS NOT NULL AND s.ended_at > s.started_at
           THEN CAST((unixepoch(s.ended_at, 'subsec') - unixepoch(s.started_at, 'subsec')) * 1000 AS INTEGER)
         ELSE NULL
       END,
       $1
     FROM (
       -- FEA-2641: genuine human turns are counted transcript-first (NULL when
       -- no parsed transcript exists, e.g. hook-only live sessions). Computed
       -- once here so the human_turns column and the is_human CASE share it.
       -- ISS-8659 moved the expression into transcriptHumanTurnsSql, which
       -- reads the parser's own $.userMessages before falling back to the
       -- role:"human" count over $.messages -- see that helper for why the
       -- array is the wrong first choice.
       SELECT s.*,
         ${transcriptHumanTurnsSql("s.metadata")} AS transcript_human_turns,
         -- FEA-3226: assistant turns are counted transcript-first from the
         -- importer's top-level $.assistantMessages count (the parser's
         -- billable round-trip count, FEA-3125) — NEVER from the visible
         -- $.messages rows, which split one billable turn across text /
         -- tool_use blocks and would overcount. NULL when the blob lacks the
         -- field (hook-only live sessions), so the event-name heuristic below
         -- stays the fallback exactly as ht.human_turns does for human turns.
         --
         -- FEA-3597: FEA-3226 also asserted, as an unverified aside, that the
         -- session_turn_bucket store "counts assistant turns correctly from
         -- $.messages" and that THIS column was the stale one. That is
         -- BACKWARDS. This rollup is canonical; the bucket store was the
         -- inflated one, by ~3x on 663 of 1,181 sessions in a 14-day window,
         -- for exactly the per-block reason stated above. FEA-3597 moved the
         -- bucket store's agent rows onto the $.tokenSeries (the billable
         -- round-trip series) so the two stores now agree by construction
         -- rather than by coincidence. ISS-5395 narrows that agreement to
         -- NON-DELEGATING sessions: the bucket store now also counts a folded
         -- subagent's round-trips (they had no other timeline to land on),
         -- while THIS column stays the parent transcript's own assistant-turn
         -- count. On a delegating session the bucket total is legitimately the
         -- larger of the two.
         ${transcriptAssistantTurnsSql("s.metadata")} AS transcript_assistant_turns
       FROM sessions s
       WHERE s.id IN (${analyticsIdPlaceholders})
     ) s
     LEFT JOIN (
       SELECT session_id,
         COUNT(*) AS event_count,
         SUM(CASE WHEN ${toolInvocationPredicate("tool_name")} THEN 1 ELSE 0 END) AS tool_invocations,
         SUM(CASE WHEN lower(event_type) LIKE '%assistant%' THEN 1 ELSE 0 END) AS agent_turns,
         SUM(CASE WHEN (lower(event_type) LIKE '%error%' OR lower(event_type) LIKE '%fail%') THEN 1 ELSE 0 END) AS error_events
       FROM events WHERE session_id IN (${analyticsIdPlaceholders}) GROUP BY session_id
     ) ev ON ev.session_id = s.id
     LEFT JOIN (
       SELECT session_id, COUNT(*) AS human_turns
       FROM events
       WHERE session_id IN (${analyticsIdPlaceholders})
         AND (lower(event_type) LIKE '%user%' OR lower(event_type) LIKE '%prompt%')
       GROUP BY session_id
     ) ht ON ht.session_id = s.id
     LEFT JOIN (
       SELECT session_id,
         -- FEA-2879: sum the EFFECTIVE totals (current + pre-compaction
         -- baseline_*) so the materialized session_analytics token counts don't
         -- drop to the post-compaction subset. est_cost sums the per-row
         -- cost_usd_estimated, which is already priced on the effective total.
         SUM(COALESCE(input_tokens, 0) + COALESCE(baseline_input, 0)) AS input_tokens,
         SUM(COALESCE(output_tokens, 0) + COALESCE(baseline_output, 0)) AS output_tokens,
         SUM(COALESCE(cache_read_tokens, 0) + COALESCE(baseline_cache_read, 0)) AS cache_read_tokens,
         SUM(COALESCE(cache_write_tokens, 0) + COALESCE(baseline_cache_write, 0)) AS cache_write_tokens,
         SUM(COALESCE(cost_usd_estimated, 0)) AS est_cost,
         -- ISS-7820: the two counts sessionEstimatedCostSql needs to tell a
         -- fully-priced window from a partial one. Spelled exactly as
         -- updateSessionCostRollupBatch's aggregate spells them — non-NULL
         -- prices against all rows — so the two writers count the same thing.
         COUNT(cost_usd_estimated) AS priced_rows,
         COUNT(*) AS token_usage_rows
       FROM token_usage WHERE session_id IN (${analyticsIdPlaceholders}) GROUP BY session_id
     ) tok ON tok.session_id = s.id`,
    ...analyticsParams
  );
  await updateSessionCostRollupBatch(tx, sessionIds, {
    requireFullyPricedTokenUsage: true,
  });
  if (options.replaceComponentUsage !== false) {
    await ensureStoredAgentComponentInvocations(
      tx,
      sessionIds,
      now,
      options.log
    );
    await rebuildAgentComponentSessionUsageFromInvocations(tx, sessionIds);
  }
  await rebuildSessionTurnBuckets(tx, sessionIds);
}

export type SessionAnalyticsRollupOptions = {
  replaceComponentUsage?: boolean;
  log: (message: string) => void;
};
