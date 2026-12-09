import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OutboxDepths } from "./soak-types";

const execFileAsync = promisify(execFile);

async function sqliteQuery(dbPath: string, sql: string): Promise<string> {
  const { stdout } = await execFileAsync(
    "sqlite3",
    ["-cmd", ".timeout 15000", "-cmd", "PRAGMA query_only=ON;", dbPath, sql],
    { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }
  );
  return stdout.trim();
}

export async function outboxDepths(dbPath: string): Promise<OutboxDepths> {
  const out = await sqliteQuery(
    dbPath,
    "SELECT (SELECT count(*) FROM agent_session_sync_outbox WHERE status='pending'), (SELECT count(*) FROM agent_session_sync_outbox WHERE status='dead_lettered'), (SELECT count(*) FROM agent_component_invocation_sync_outbox WHERE status='pending');"
  );
  const [pending, deadLettered, invocationPending] = out
    .split("|")
    .map((value) => Number(value));
  return { pending, deadLettered, invocationPending };
}

export async function baselineOutboxIds(dbPath: string): Promise<string[]> {
  const out = await sqliteQuery(
    dbPath,
    "SELECT external_session_id FROM agent_session_sync_outbox WHERE status='pending' ORDER BY external_session_id;"
  );
  return splitIdRows(out);
}

export async function localSessionIds(dbPath: string): Promise<string[]> {
  const out = await sqliteQuery(dbPath, "SELECT id FROM sessions ORDER BY id;");
  return splitIdRows(out);
}

export async function sessionIdsWithEvents(dbPath: string): Promise<string[]> {
  const out = await sqliteQuery(
    dbPath,
    "SELECT s.id FROM sessions s WHERE EXISTS (SELECT 1 FROM events e WHERE e.session_id = s.id) ORDER BY s.id;"
  );
  return splitIdRows(out);
}

function splitIdRows(out: string): string[] {
  return out.length === 0 ? [] : out.split("\n");
}
