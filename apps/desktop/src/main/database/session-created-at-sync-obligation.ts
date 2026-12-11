import { AgentSessionSyncClass } from "../agent-sync/agent-session-sync-contract.js";
import {
  AGENT_SESSION_SYNC_SOURCE_KIND,
  splitAgentSessionSyncSourceKey,
} from "../agent-sync/agent-session-sync-source.js";
import type { Prisma } from "./generated/client.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";
import {
  buildOutboxUpsertParams,
  buildOutboxUpsertSql,
} from "./sync-outbox-store.js";

export async function enqueueSessionLaneResyncInTx(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe" | "$queryRawUnsafe">,
  args: { sessionIds: readonly string[]; now: string }
): Promise<{ enqueued: number; sourceKey: string | null }> {
  if (args.sessionIds.length === 0) {
    return { enqueued: 0, sourceKey: null };
  }
  const sourceKey = await readSessionLaneOutboxKey(tx);
  if (sourceKey === null) {
    return { enqueued: 0, sourceKey: null };
  }
  await tx.$executeRawUnsafe(
    buildOutboxUpsertSql(args.sessionIds.length),
    ...buildOutboxUpsertParams(
      sourceKey,
      args.now,
      args.sessionIds.map((externalSessionId) => ({
        externalSessionId,
        syncClass: AgentSessionSyncClass.Backfill,
      }))
    )
  );
  return { enqueued: args.sessionIds.length, sourceKey };
}
const SESSION_LANE_KEY_PREFIX = `${AGENT_SESSION_SYNC_SOURCE_KIND}:`;

const SYNC_STATE_RECENCY_SQL = allOrNothingCanonicalSortSql(
  canonicalRankingKeySql("s.updated_at"),
  "s.updated_at",
  ""
);

async function readSessionLaneOutboxKey(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">
): Promise<string | null> {
  const [row] = await tx.$queryRawUnsafe<{ source_key: string }[]>(
    `SELECT ranked.source_key AS source_key
       FROM (
         SELECT s.source_key AS source_key,
                ${SYNC_STATE_RECENCY_SQL} AS recency
           FROM sync_state s
          WHERE substr(s.source_key, 1, $1) = $2
       ) ranked
      ORDER BY ranked.recency DESC, ranked.source_key DESC
      LIMIT 1`,
    SESSION_LANE_KEY_PREFIX.length,
    SESSION_LANE_KEY_PREFIX
  );
  return row && splitAgentSessionSyncSourceKey(row.source_key)
    ? row.source_key
    : null;
}
