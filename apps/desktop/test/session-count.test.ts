import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { ipcSessionCount } from "../src/main/dashboard/agent-dashboard-ipc-perf.js";
import { createSqliteSessionStore } from "../src/main/database/read-stores.js";
import { countSqliteSessions } from "../src/main/database/session-count.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const PERF_MODULE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/dashboard/agent-dashboard-ipc-perf.ts"
);
const READ_STORES_MODULE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/read-stores.ts"
);
const READER_DELEGATE_COUNT_PATTERN = /\.session\.count\(/;
const SSOT_HELPER_PATTERN = /countSqliteSessions/;
const MAIN_PROCESS_PRISMA_CALLBACK_PATTERN = /\bprisma\.(?:read|write)\(/;
const CLONE_SAFE_COUNT_PATTERN = /agentDatabase\.sessions\.count\(\)/;
const LINE_COMMENT_PATTERN = /\/\/.*$/gm;
const BLOCK_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;

function sourceWithoutComments(modulePath: string): string {
  return readFileSync(modulePath, "utf8")
    .replace(BLOCK_COMMENT_PATTERN, "")
    .replace(LINE_COMMENT_PATTERN, "");
}

test("countSqliteSessions / ipcSessionCount count the real sessions table", async () => {
  const { prisma, close } = await openTestPrisma();
  const agentDatabase = {
    prisma,
    sessions: createSqliteSessionStore(prisma),
  } as unknown as SqliteAgentDatabase;
  try {
    assert.equal(await prisma.read((r) => countSqliteSessions(r)), 0);
    assert.equal(await ipcSessionCount(agentDatabase), 0);

    for (let i = 0; i < 5; i += 1) {
      await prisma.write((client) =>
        client.session.create({ data: { id: `s${i}` } })
      );
    }

    assert.equal(await prisma.read((r) => countSqliteSessions(r)), 5);
    assert.equal(await ipcSessionCount(agentDatabase), 5);
  } finally {
    await close();
  }
});

test("countSqliteSessions honours an optional filter clause + params", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    for (const [id, status] of [
      ["a", "ended"],
      ["b", "running"],
      ["c", "running"],
    ] as const) {
      await prisma.write((client) =>
        client.session.create({ data: { id, status } })
      );
    }
    assert.equal(
      await prisma.read((r) =>
        countSqliteSessions(r, "WHERE s.status = $1", ["running"])
      ),
      2
    );
  } finally {
    await close();
  }
});

test("sessions.count() counts via the SSOT helper, not a reader-pool delegate", () => {
  const storeCode = sourceWithoutComments(READ_STORES_MODULE_PATH);
  assert.match(
    storeCode,
    SSOT_HELPER_PATTERN,
    "read-stores.ts `sessions.count()` must count via the countSqliteSessions SSOT helper"
  );
  assert.doesNotMatch(
    storeCode,
    READER_DELEGATE_COUNT_PATTERN,
    "read-stores.ts must not call `.session.count()`; the reader-pool delegate returns 0 in packaged builds (FEA-2211)"
  );
});

test("ipcSessionCount routes through the clone-safe sessions.count() method", () => {
  const perfCode = sourceWithoutComments(PERF_MODULE_PATH);
  assert.match(
    perfCode,
    CLONE_SAFE_COUNT_PATTERN,
    "ipcSessionCount must count via the clone-safe agentDatabase.sessions.count() method (FEA-2252)"
  );
  assert.doesNotMatch(
    perfCode,
    MAIN_PROCESS_PRISMA_CALLBACK_PATTERN,
    "ipcSessionCount must not issue a prisma.read/write callback from the main process; it can't cross the db-host boundary (FEA-2252)"
  );
  assert.doesNotMatch(
    perfCode,
    READER_DELEGATE_COUNT_PATTERN,
    "ipcSessionCount must not call `.session.count()`; the reader-pool delegate returns 0 in packaged builds (FEA-2211)"
  );
});
