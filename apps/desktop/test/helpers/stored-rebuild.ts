import { effectiveDataRevision } from "../../src/main/collectors/engine/effective-data-revision.js";

type StoredRebuildDb = {
  run(sql: string, ...params: unknown[]): Promise<unknown>;
  rebuildComponentInvocationsFromStoredRows(
    sessionId: string,
    currentRevision: number
  ): Promise<{
    rebuilt: boolean;
    activeRace: boolean;
    needsResync?: boolean;
  }>;
};

export function markStaleForRebuild(
  db: StoredRebuildDb,
  sessionId: string
): Promise<unknown> {
  return db.run(
    "UPDATE sessions SET data_revision = $1 WHERE id = $2",
    effectiveDataRevision() - 1,
    sessionId
  );
}

export async function staleRebuildFromStoredRows(
  db: StoredRebuildDb,
  sessionId: string
): Promise<{
  rebuilt: boolean;
  activeRace: boolean;
  needsResync?: boolean;
}> {
  await markStaleForRebuild(db, sessionId);
  return await db.rebuildComponentInvocationsFromStoredRows(
    sessionId,
    effectiveDataRevision()
  );
}
