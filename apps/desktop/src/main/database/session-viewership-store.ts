import { z } from "zod";
import { MAX_DB_ID_LENGTH } from "./ipc-validation.js";
import type {
  DesktopPrisma,
  DesktopPrismaReadClient,
} from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

export const SESSION_VIEWERSHIP_RECORD_STORE_OP = "sessionViewership.record";

const MAX_VIEWED_AT_CHARS = 40;

export const sessionViewershipRecordArgsSchema = z.tuple([
  z.string().min(1).max(MAX_DB_ID_LENGTH),
  z.string().min(1).max(MAX_VIEWED_AT_CHARS),
]);

export async function recordThreadViewed(
  prisma: DesktopPrisma,
  sessionId: string,
  viewedAt: string
): Promise<boolean> {
  const inserted = await prisma.write(async (client) => {
    const written = await client.$executeRawUnsafe(
      `INSERT INTO session_viewership (session_id, first_viewed_at)
       SELECT $1, $2
       WHERE EXISTS (SELECT 1 FROM sessions WHERE id = $3)
       ON CONFLICT (session_id) DO NOTHING`,
      sessionId,
      viewedAt,
      sessionId
    );
    if (written > 0) {
      await client.$executeRawUnsafe(
        `UPDATE sessions SET updated_at = $1
         WHERE id = $2 AND (updated_at IS NULL OR updated_at < $1)`,
        viewedAt,
        sessionId
      );
    }
    return written;
  });
  if (inserted > 0) {
    return true;
  }
  return await hasRecordedThreadView(prisma, sessionId);
}

export async function selectViewedSessionIds(
  reader: DesktopPrismaReadClient,
  sessionIds: readonly string[]
): Promise<ReadonlySet<string>> {
  if (sessionIds.length === 0) {
    return new Set<string>();
  }
  const rows = await selectRowsByIds<{ session_id: string }>(
    reader,
    "SELECT session_id FROM session_viewership WHERE session_id IN (__IDS__)",
    [...sessionIds]
  );
  return new Set(rows.map((row) => row.session_id));
}

async function hasRecordedThreadView(
  prisma: DesktopPrisma,
  sessionId: string
): Promise<boolean> {
  const rows = await prisma.client.$queryRawUnsafe<{ one: number }[]>(
    "SELECT 1 AS one FROM session_viewership WHERE session_id = $1",
    sessionId
  );
  return rows.length > 0;
}
