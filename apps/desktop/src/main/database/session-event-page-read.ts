import {
  encodeSessionEventCursor,
  type SessionEventCursor,
} from "@repo/api/src/types/agent-session-event-cursor";
import type { AgentSessionEventsPage } from "@repo/api/src/types/agent-session-events-page";
import { parseJsonValueText } from "../agent-sync/agent-sync-json-text.js";
import type { SqliteEventRow } from "./db-row-types.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { eventRowProjection } from "./sync-source-bounded-reads.js";

export type SessionEventPageRequest = {
  sessionId: string;
  after?: SessionEventCursor;
  limit: number;
};

export async function readSessionEventPage(
  prisma: DesktopPrisma,
  input: SessionEventPageRequest
): Promise<AgentSessionEventsPage | null> {
  const { sessionId, after, limit } = input;
  if (!(Number.isSafeInteger(limit) && limit > 0)) {
    throw new RangeError(
      `session event page limit must be a positive integer, got ${String(limit)}`
    );
  }
  const rows = await prisma.read(async (reader) => {
    const sessionRows = await reader.$queryRawUnsafe<{ id: string }[]>(
      "SELECT id FROM sessions WHERE id = $1 LIMIT 1",
      sessionId
    );
    if (sessionRows.length === 0) {
      return null;
    }
    const fetchLimit = limit + 1;
    const projection = eventRowProjection("data");
    if (after) {
      // lexical-timestamp-ok: the order contract is `selectEventRows`' own
      // (sync-source-bounded-reads.ts, its seeded no-lexical-timestamp-aggregate
      // entry) and the cursor operands are bind parameters copied from rows that
      // read served in that order, never a stored value compared across forms.
      return reader.$queryRawUnsafe<SqliteEventRow[]>(
        `
        SELECT${projection}
        FROM events
        WHERE session_id = $1
          AND (created_at > $2 OR (created_at = $2 AND id > $3))
        ORDER BY created_at ASC, id ASC
        LIMIT $4
        `,
        sessionId,
        after.createdAt,
        after.externalEventId,
        fetchLimit
      );
    }
    // lexical-timestamp-ok: same order contract as the cursored statement above
    // — the first page must start where `selectEventRows`' prefix starts.
    return reader.$queryRawUnsafe<SqliteEventRow[]>(
      `
      SELECT${projection}
      FROM events
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC
      LIMIT $2
      `,
      sessionId,
      fetchLimit
    );
  });
  if (rows === null) {
    return null;
  }
  const served = rows.slice(0, limit);
  const events = served.map((row) => ({
    externalEventId: String(row.id),
    agentExternalId: row.agent_id,
    eventType: row.event_type,
    toolName: row.tool_name,
    summary: row.summary,
    data: parseJsonValueText(row.data),
    createdAt: row.created_at,
  }));
  const last = served.at(-1);
  const nextCursor =
    rows.length > limit && last
      ? encodeSessionEventCursor({
          createdAt: last.created_at ?? "",
          externalEventId: String(last.id),
        })
      : null;
  return {
    events,
    ...(nextCursor === null ? {} : { nextCursor }),
  };
}

export function createSessionEventPageReader(prisma: DesktopPrisma): {
  loadSessionEventPage: (
    input: SessionEventPageRequest
  ) => Promise<AgentSessionEventsPage | null>;
} {
  return {
    loadSessionEventPage: (input: SessionEventPageRequest) =>
      readSessionEventPage(prisma, input),
  };
}
