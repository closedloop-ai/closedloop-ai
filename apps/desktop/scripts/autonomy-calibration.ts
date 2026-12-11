import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { isHeadlessEntrypoint } from "@repo/lib/session-trace/headless";
import {
  type SessionInput,
  scoreSession,
  text,
} from "./autonomy-calibration-lib.js";
import { renderCalibrationReport } from "./autonomy-calibration-report.js";

const DEFAULT_STORE_PATH = join(
  homedir(),
  "Library",
  "Application Support",
  "Closedloop",
  "agent-dashboard.sqlite"
);

async function main(): Promise<void> {
  const storePath = process.argv[2] ?? DEFAULT_STORE_PATH;
  if (!existsSync(storePath)) {
    process.stderr.write(
      `No store at ${storePath}\nPass a path: pnpm exec tsx scripts/autonomy-calibration.ts <agent-dashboard.sqlite>\n`
    );
    process.exitCode = 1;
    return;
  }
  const workDir = mkdtempSync(join(tmpdir(), "autonomy-calibration-"));
  try {
    const snapshot = snapshotStore(storePath, workDir);
    const inputs = await loadSessionInputs(snapshot);
    const scored = inputs.map(scoreSession);
    process.stdout.write(renderCalibrationReport(storePath, scored));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function snapshotStore(storePath: string, workDir: string): string {
  const target = join(workDir, "agent-dashboard.sqlite");
  for (const suffix of ["-wal", "-shm"]) {
    if (existsSync(`${storePath}${suffix}`)) {
      copyFileSync(`${storePath}${suffix}`, `${target}${suffix}`);
    }
  }
  copyFileSync(storePath, target);
  return target;
}

async function loadSessionInputs(dbPath: string): Promise<SessionInput[]> {
  const client = createClient({ url: `file:${dbPath}` });
  try {
    const sessions = await client.execute(
      `SELECT id,
              harness,
              json_extract(metadata, '$.entrypoint') AS entrypoint
       FROM sessions`
    );
    const messages = await client.execute(
      `SELECT s.id AS id,
              json_extract(m.value, '$.role') AS role,
              json_extract(m.value, '$.timestamp') AS ts
       FROM sessions s, json_each(s.metadata, '$.messages') m
       WHERE json_extract(m.value, '$.timestamp') IS NOT NULL
         AND json_extract(m.value, '$.role') IS NOT NULL`
    );
    const events = await client.execute(
      "SELECT session_id AS id, created_at AS ts FROM events"
    );
    const tokenEvents = await client.execute(
      "SELECT session_id AS id, created_at AS ts FROM token_events"
    );

    const byId = new Map<string, SessionInput>();
    for (const row of sessions.rows) {
      const id = text(row.id);
      if (!id) {
        continue;
      }
      byId.set(id, {
        id,
        harness: text(row.harness),
        headless: isHeadlessEntrypoint(text(row.entrypoint)),
        promptTimestamps: [],
        agentActivityTimestamps: [],
        activityTimestamps: [],
      });
    }
    for (const row of messages.rows) {
      const session = byId.get(text(row.id) ?? "");
      const ts = text(row.ts);
      if (!(session && ts)) {
        continue;
      }
      session.activityTimestamps.push(ts);
      if (text(row.role) === "human") {
        session.promptTimestamps.push(ts);
      } else {
        session.agentActivityTimestamps.push(ts);
      }
    }
    for (const row of [...events.rows, ...tokenEvents.rows]) {
      const session = byId.get(text(row.id) ?? "");
      const ts = text(row.ts);
      if (!(session && ts)) {
        continue;
      }
      session.activityTimestamps.push(ts);
      session.agentActivityTimestamps.push(ts);
    }
    return [...byId.values()];
  } finally {
    client.close();
  }
}

await main();
