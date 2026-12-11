import {
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForColumnsPresent,
} from "./desktop-seed-core";

const EVENTS_TABLE = "events";
const EVENT_REQUIRED_COLUMNS = [
  "id",
  "session_id",
  "event_type",
  "tool_name",
  "summary",
  "created_at",
] as const;

export type SessionEventSeed = {
  eventType: string;
  toolName?: string | null;
  summary: string;
  createdAt: string | null;
};

export async function seedSessionEvents(
  userDataDir: string,
  sessionId: string,
  events: readonly SessionEventSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForColumnsPresent(
      client,
      EVENTS_TABLE,
      EVENT_REQUIRED_COLUMNS,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );
    await client.batch(
      events.map((event, index) => ({
        sql: `INSERT INTO events
                (id, session_id, event_type, tool_name, summary, created_at)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          `${sessionId}-event-${index}`,
          sessionId,
          event.eventType,
          event.toolName ?? null,
          event.summary,
          event.createdAt,
        ],
      })),
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
