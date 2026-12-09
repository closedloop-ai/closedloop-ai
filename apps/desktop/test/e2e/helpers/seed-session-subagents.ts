import {
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForColumnsPresent,
} from "./desktop-seed-core";

const AGENTS_TABLE = "agents";
const AGENT_REQUIRED_COLUMNS = [
  "id",
  "session_id",
  "name",
  "type",
  "subagent_type",
  "status",
  "started_at",
  "updated_at",
  "ended_at",
] as const;

const SUBAGENT_ROW_TYPE = "subagent";

export type SessionSubagentSeed = {
  name: string;
  subagentType: string;
  startedAt: string;
  endedAt?: string | null;
  status?: string;
};

export async function seedSessionSubagents(
  userDataDir: string,
  sessionId: string,
  subagents: readonly SessionSubagentSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForColumnsPresent(
      client,
      AGENTS_TABLE,
      AGENT_REQUIRED_COLUMNS,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );
    await client.batch(
      subagents.map((subagent, index) => ({
        sql: `INSERT INTO agents
                (id, session_id, name, type, subagent_type, status,
                 started_at, updated_at, ended_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          `${sessionId}-sub-${index}`,
          sessionId,
          subagent.name,
          SUBAGENT_ROW_TYPE,
          subagent.subagentType,
          subagent.status ?? "completed",
          subagent.startedAt,
          subagent.endedAt ?? subagent.startedAt,
          subagent.endedAt ?? null,
        ],
      })),
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
