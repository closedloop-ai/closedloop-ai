import type { SyncedSessionLoadOptions } from "../agent-sync/agent-session-sync-source.js";
import type { SqliteTokenEventRow } from "./db-row-types.js";
import type { DesktopPrismaReadClient } from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export function selectTokenEventRows(
  reader: DesktopPrismaReadClient,
  ids: string[],
  options?: SyncedSessionLoadOptions
): Promise<SqliteTokenEventRow[]> {
  return selectRowsByIds<SqliteTokenEventRow>(
    reader,
    `
      SELECT
        session_id,
        ${tokenEventSelectColumns(options)}
      FROM token_events
      WHERE session_id IN (__IDS__)
      ORDER BY session_id ASC, created_at ASC, model ASC, transport_id ASC
    `,
    ids
  );
}

function tokenEventSelectColumns(options?: SyncedSessionLoadOptions): string {
  const syncOnlyColumns = options?.omitTokenEventCostColumns
    ? ""
    : `,
        source_identity,
        cost_summary`;
  return `transport_id,
        model,
        created_at,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        cache_write_5m_tokens,
        cache_write_1h_tokens,
        cost_usd_estimated,
        input_cost_usd_estimated,
        output_cost_usd_estimated,
        cache_read_cost_usd_estimated,
        cache_creation_cost_usd_estimated,
        agent_id${syncOnlyColumns}`;
}
