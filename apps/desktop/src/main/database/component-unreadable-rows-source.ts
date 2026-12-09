/**
 * @file component-unreadable-rows-source.ts
 * @description ISS-11446: the cursor-independent read behind the component
 * lane's unreadable-row sweep (`agent-component-unreadable-row-sweep.ts`).
 *
 * A row whose stored `last_seen_at` is present but carries no readable instant
 * ranks to the keyset floor (ISS-11327). Once the cursor has advanced past it,
 * `listAgentComponentCursorRows` never selects it again; this read finds it by
 * the same rank expression, paged by `id` so successive calls visit every such
 * row with each read bounded by `limit`. `content_hash` rides along so the sweep
 * can tell a changed row from one it already handed over.
 */

import { COMPONENT_CURSOR_RANK_FLOOR } from "../../shared/component-cursor-rank-floor.js";
import { componentCursorCanonicalRankSql } from "./component-cursor-rank.js";
import type { SqliteAgentComponentCursorRow } from "./component-sync-source.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type SqliteUnreadableComponentRow = SqliteAgentComponentCursorRow & {
  content_hash: string | null;
};

const RANK_SQL = componentCursorCanonicalRankSql("last_seen_at");

export async function listUnreadableAgentComponentCursorRows(
  prisma: DesktopPrisma,
  afterId: string,
  limit: number
): Promise<SqliteUnreadableComponentRow[]> {
  return await prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteUnreadableComponentRow[]>(
      `
      SELECT id, last_seen_at, uninstalled_at, content_hash,
             ${RANK_SQL} AS "cursor_key"
      FROM agent_components
      WHERE last_seen_at IS NOT NULL
        AND ${RANK_SQL} = $1
        AND id > $2
      ORDER BY id ASC
      LIMIT $3
      `,
      COMPONENT_CURSOR_RANK_FLOOR,
      afterId,
      limit
    )
  );
}
