import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Harness } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-06-07T12:00:00.000Z";
const STARTED_AT = "2026-06-07T10:00:00.000Z";
const ENDED_AT = "2026-06-07T10:30:00.000Z";
const T1 = "2026-06-07T10:01:00.000Z";
const T2 = "2026-06-07T10:02:00.000Z";
// Both importer writers used to keep only the first 500 characters (ISS-14597, CAP-036).
const LONG_TASK = `${"t".repeat(600)}-end`;

let dir: string;
let db: SqliteAgentDatabase;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "iss14597-subagent-task-"));
  db = await openTestDb(dir, { now: () => NOW });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

async function tasksById(sessionId: string): Promise<Record<string, string>> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { id: string; task: string }[]
  >(
    "SELECT id, task FROM agents WHERE session_id = $1 AND type = 'subagent'",
    sessionId
  );
  return Object.fromEntries(rows.map((row) => [row.id, row.task]));
}

describe("importer subagent task text", () => {
  it("stores a parser subagent's task and an Agent delegation's prompt whole past 500 characters", async () => {
    const sessionId = "iss14597-long-task";
    await db.importer.importSession(
      makeSession({
        sessionId,
        startedAt: STARTED_AT,
        endedAt: ENDED_AT,
        subagents: [
          {
            id: "worker",
            name: "worker",
            task: LONG_TASK,
            startedAt: T1,
            endedAt: T2,
          },
        ],
        toolUses: [
          {
            name: "Agent",
            id: "toolu_long",
            timestamp: T1,
            input: { description: "delegated", prompt: LONG_TASK },
          },
        ],
      }),
      Harness.Claude
    );

    expect(await tasksById(sessionId)).toEqual({
      [`${sessionId}-parser-sub-worker`]: LONG_TASK,
      [`${sessionId}-sub-toolu_long`]: LONG_TASK,
    });
  });
});
