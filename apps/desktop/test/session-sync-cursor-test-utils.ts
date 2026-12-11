import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";

export async function updatedAtOf(
  db: SqliteAgentDatabase,
  sessionId: string
): Promise<string> {
  const rows = await db.syncSource.listAllSessionCursorRows();
  const row = rows.find((candidate) => candidate.id === sessionId);
  return row?.updated_at ?? `<absent: ${sessionId}>`;
}

export async function selectedSince(
  db: SqliteAgentDatabase,
  watermark: string,
  observed: readonly string[]
): Promise<string[]> {
  const rows = await db.syncSource.listUpdatedSessionCursorRows(watermark, [
    ...observed,
  ]);
  return rows.map((row) => row.id);
}
