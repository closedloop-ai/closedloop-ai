import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type { openTestDb } from "./agent-db-test-utils.js";
import { fakeCollector } from "./normalized-session-test-utils.js";

export type RebuildTestDb = Awaited<ReturnType<typeof openTestDb>>;

export type SessionProjectionMarkerRow = {
  name: string | null;
  cwd: string | null;
  data_revision: number;
  projection_known_good_revision: string | null;
  projection_candidate_revision: string | null;
};

export async function readSessionProjectionMarkers(
  db: RebuildTestDb,
  sessionId: string
): Promise<SessionProjectionMarkerRow | undefined> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    SessionProjectionMarkerRow[]
  >(
    `SELECT name, cwd, data_revision,
            projection_known_good_revision, projection_candidate_revision
       FROM sessions WHERE id = $1`,
    sessionId
  );
  return rows[0];
}

export async function readSessionEventIds(
  db: RebuildTestDb,
  sessionId: string
): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ id: string; tool_name: string | null }>
  >(
    "SELECT id, tool_name FROM events WHERE session_id = $1 ORDER BY id",
    sessionId
  );
  return rows.map((row) => `${row.id}|${row.tool_name ?? ""}`);
}

export async function setSessionDataRevision(
  db: RebuildTestDb,
  sessionId: string,
  revision: number
): Promise<void> {
  await db.run(
    "UPDATE sessions SET data_revision = $1 WHERE id = $2",
    revision,
    sessionId
  );
}

export function rebuildSessionFrom(
  db: RebuildTestDb,
  sessionId: string,
  candidate: NormalizedSession,
  log?: (message: string) => void
) {
  return runDataRevisionRebuild({
    collectors: [
      fakeCollector("claude", {
        sources: [`/fake/${sessionId}.jsonl`],
        parse: () => Promise.resolve([candidate]),
        sessionIdForSource: () => sessionId,
      }),
    ],
    db,
    log,
  });
}
