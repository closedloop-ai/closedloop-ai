import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const TIME_CREATED = 1_710_000_000_000;
export const TIME_UPDATED = 1_710_000_060_000;
export const SESSION_VERSION = "1.15.5";
export const SESSION_MODEL_ID = "oc-model";
export const SESSION_PERMISSION = "";

export function sessionSlug(id: string): string {
  return `slug-${id}`;
}

export const UNPARSEABLE_TOKENS = -5;

export const UNPARSEABLE_TIMESTAMP = 8_700_000_000_000_000;

const SCHEMA_DDL = `
  CREATE TABLE session (
    id TEXT PRIMARY KEY, parent_id TEXT, slug TEXT, directory TEXT NOT NULL,
    title TEXT NOT NULL, version TEXT NOT NULL, agent TEXT, model TEXT,
    permission TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
    tokens_input INTEGER DEFAULT 0 NOT NULL, tokens_output INTEGER DEFAULT 0 NOT NULL,
    tokens_reasoning INTEGER DEFAULT 0 NOT NULL, tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
    tokens_cache_write INTEGER DEFAULT 0 NOT NULL,
    summary_additions, summary_deletions, summary_files, summary_diffs
  );
  CREATE TABLE message (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE part (
    id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
    time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
  );
`;

export type SessionSpec = {
  id: string;
  parentId?: string | null;
  tokensInput?: number;
  withoutMessages?: boolean;
  timeCreated?: number;
  timeUpdated?: number;
};

export function insertSession(db: DatabaseSync, spec: SessionSpec): void {
  const timeCreated = spec.timeCreated ?? TIME_CREATED;
  const timeUpdated = spec.timeUpdated ?? TIME_UPDATED;
  db.prepare(`
    INSERT INTO session (
      id, parent_id, slug, directory, title, version, agent, model, permission,
      time_created, time_updated, tokens_input, tokens_output,
      tokens_reasoning, tokens_cache_read, tokens_cache_write,
      summary_additions, summary_deletions, summary_files, summary_diffs
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    spec.id,
    spec.parentId ?? null,
    sessionSlug(spec.id),
    "/workspace/my-project",
    `Title ${spec.id}`,
    SESSION_VERSION,
    "build",
    JSON.stringify({ id: SESSION_MODEL_ID, providerID: "opencode" }),
    SESSION_PERMISSION,
    timeCreated,
    timeUpdated,
    spec.tokensInput ?? 10,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    null
  );
  if (spec.withoutMessages) {
    return;
  }
  const insertMessage = db.prepare(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)"
  );
  insertMessage.run(
    `${spec.id}-msg-user`,
    spec.id,
    timeCreated,
    timeCreated,
    JSON.stringify({ role: "user", time: { created: timeCreated } })
  );
  insertMessage.run(
    `${spec.id}-msg-assistant`,
    spec.id,
    timeCreated + 30_000,
    timeCreated + 30_000,
    JSON.stringify({
      role: "assistant",
      time: { created: timeCreated + 30_000 },
    })
  );
}

export function writeOpencodeDb(dir: string, specs: SessionSpec[]): string {
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_DDL);
  for (const spec of specs) {
    insertSession(db, spec);
  }
  db.close();
  return dbPath;
}
