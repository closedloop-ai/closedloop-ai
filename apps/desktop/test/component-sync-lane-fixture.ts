import { componentCursorRank } from "../src/main/database/component-cursor-rank.js";
import { listAgentComponentCursorRows } from "../src/main/database/component-sync-source.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

export const CURSOR_PAGE_SIZE = 50;

export type InventoryRow = {
  id: string;
  lastSeenAt: string | null;
  uninstalledAt: string | null;
};

const READ_ROW_SQL = `SELECT id,
        last_seen_at AS "lastSeenAt",
        uninstalled_at AS "uninstalledAt"
   FROM agent_components
  WHERE external_id = $1`;

export async function readRow(
  prisma: DesktopPrisma,
  externalId: string
): Promise<InventoryRow> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<InventoryRow[]>(READ_ROW_SQL, externalId)
  );
  const row = rows[0];
  if (rows.length !== 1 || row === undefined) {
    throw new Error(
      `expected exactly one agent_components row for ${externalId}, got ${rows.length}`
    );
  }
  return row;
}

export async function idsFromCursor(
  prisma: DesktopPrisma,
  sinceTs: string,
  sinceId: string
): Promise<string[]> {
  const rows = await listAgentComponentCursorRows(
    prisma,
    sinceTs,
    sinceId,
    CURSOR_PAGE_SIZE
  );
  return rows.map((row) => row.id);
}

export function createSyncLaneSimulator(prisma: DesktopPrisma) {
  let cursorTs = "";
  let cursorId = "";
  const uninstallsDelivered: string[] = [];

  async function drain(): Promise<void> {
    for (;;) {
      const rows = await listAgentComponentCursorRows(
        prisma,
        cursorTs,
        cursorId,
        CURSOR_PAGE_SIZE
      );
      const last = rows.at(-1);
      if (last === undefined) {
        return;
      }
      const ids = rows.map((row) => row.id);
      const loaded = await prisma.read((reader) =>
        reader.$queryRawUnsafe<InventoryRow[]>(
          `SELECT id,
                  last_seen_at AS "lastSeenAt",
                  uninstalled_at AS "uninstalledAt"
             FROM agent_components
            WHERE id IN (${ids.map((_, index) => `$${index + 1}`).join(", ")})`,
          ...ids
        )
      );
      for (const row of loaded) {
        if (row.uninstalledAt !== null) {
          uninstallsDelivered.push(row.id);
        }
      }
      cursorTs = last.cursor_key ?? componentCursorRank(last.last_seen_at);
      cursorId = last.id;
    }
  }

  return { drain, uninstallsDelivered };
}
