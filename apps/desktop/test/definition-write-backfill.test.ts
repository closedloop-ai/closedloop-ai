import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { afterEach, test, vi } from "vitest";
import { backfillDefinitionWriteHashes } from "../src/main/collectors/parsing/definition-write-backfill.js";
import type { BackfillTranscriptEntry } from "../src/main/collectors/parsing/transcript-sources.js";
import {
  Harness,
  type NormalizedToolUse,
} from "../src/main/collectors/types.js";
import {
  BASELINE_MIGRATIONS,
  LEGACY_SCHEMA_REASSERT_SEQUENCE,
} from "../src/main/database/migration/baseline-schema.js";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import { runDesktopMigrations } from "../src/main/database/migration/migration-runner.js";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makeSession } from "./normalized-session-test-utils.js";

const COLUMN_MIGRATION =
  "20261117221100_iss14348_session_definition_write_hashes";
const NOW = "2026-11-17T12:00:00.000Z";
const STARTED_AT = "2026-11-01T11:00:00.000Z";
const SKILL_PATH = "/repo/.claude/skills/release-notes/SKILL.md";
const SKILL_CONTENT = "---\nname: release-notes\n---\nWrite the notes.\n";
const SKILL_HASH = usageScopeHashForContent(
  SKILL_CONTENT,
  AgentComponentKind.Skill
);
const WRITE: NormalizedToolUse = {
  name: "Write",
  timestamp: NOW,
  input: { file_path: SKILL_PATH, content: SKILL_CONTENT },
  isError: false,
};

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

test("the column migration owes a walk for every stored session, and an empty store owes none", async () => {
  const migrationIndex = MIGRATIONS.findIndex(
    ({ name }) => name === COLUMN_MIGRATION
  );
  assert.ok(migrationIndex > 0, "the column migration is in the manifest");
  const dir = await tempDir();
  const legacy = await openMigrationDatabase(
    path.join(dir, "agent-dashboard.pgdata")
  );
  try {
    await runDesktopMigrations(legacy.db, {
      migrations: MIGRATIONS.slice(0, migrationIndex),
      baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
      baselineMigrations: BASELINE_MIGRATIONS,
    });
    await legacy.db.query(
      `INSERT INTO sessions (id, name, status, started_at, updated_at)
       VALUES ('pre-upgrade', 'Pre-upgrade session', 'inactive', $1, $1)`,
      [STARTED_AT]
    );
  } finally {
    await legacy.db.close();
  }
  const upgraded = await openDb(dir);
  assert.deepEqual(await owedIds(upgraded), ["pre-upgrade"]);

  const fresh = await openDb(await tempDir());
  assert.deepEqual(await owedIds(fresh), []);
});

test("a pre-upgrade session gets its hashes once and resyncs once", async () => {
  const db = await openDb(await tempDir());
  await importWithWrite(db, "pre-upgrade");
  await simulatePreUpgrade(db, "pre-upgrade");
  const parse = vi.fn(() =>
    Promise.resolve(
      makeSession({ sessionId: "pre-upgrade", toolUses: [WRITE] })
    )
  );
  const entries = [entry("pre-upgrade", parse)];

  const first = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: () => entries,
  });
  const afterFirst = await storedRow(db, "pre-upgrade");
  const second = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: () => entries,
  });

  assert.equal(first.updated, 1);
  assert.deepEqual(JSON.parse(afterFirst.hashes ?? "null"), [
    { hash: SKILL_HASH, writtenAt: NOW },
  ]);
  assert.notEqual(afterFirst.updatedAt, STARTED_AT);
  assert.equal(second.owed, 0);
  assert.equal(parse.mock.calls.length, 1);
  assert.deepEqual(await storedRow(db, "pre-upgrade"), afterFirst);
  assert.deepEqual(await owedIds(db), []);
});

test("a session a re-import refilled since the upgrade is not walked again", async () => {
  const db = await openDb(await tempDir());
  await importWithWrite(db, "refilled");
  await db.prisma.write((client) =>
    client.definitionWriteBackfillOwed.createMany({
      data: [{ sessionId: "refilled" }],
    })
  );
  const before = await storedRow(db, "refilled");
  const parse = vi.fn(() => Promise.resolve(null));

  const result = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: () => [entry("refilled", parse)],
  });

  assert.equal(result.cleared, 1);
  assert.equal(parse.mock.calls.length, 0);
  assert.deepEqual(await storedRow(db, "refilled"), before);
  assert.deepEqual(await owedIds(db), []);
});

test("a live import that fills the column mid-walk is not overwritten by the walk", async () => {
  const db = await openDb(await tempDir());
  await importWithWrite(db, "racing");
  await simulatePreUpgrade(db, "racing");
  const fresh = "fresh-import-value";
  const parse = vi.fn(async () => {
    await db.prisma.write((client) =>
      client.session.update({
        where: { id: "racing" },
        data: { definitionWriteHashes: fresh },
        select: { id: true },
      })
    );
    return makeSession({ sessionId: "racing", toolUses: [WRITE] });
  });

  const result = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: () => [entry("racing", parse)],
  });

  assert.equal(result.updated, 0);
  assert.equal((await storedRow(db, "racing")).hashes, fresh);
  assert.deepEqual(await owedIds(db), []);
});

test("a fresh install owes nothing and lists no transcript", async () => {
  const db = await openDb(await tempDir());
  await importWithWrite(db, "fresh");
  const list = vi.fn((): BackfillTranscriptEntry[] => []);

  const result = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: list,
  });

  assert.equal(result.owed, 0);
  assert.equal(list.mock.calls.length, 0);
});

test("a walk that finds no definition write leaves the row unadvertised, and an unmatched owed row is cleared", async () => {
  const db = await openDb(await tempDir());
  await importWithWrite(db, "edit-only");
  await importWithWrite(db, "gone");
  for (const id of ["edit-only", "gone"]) {
    await simulatePreUpgrade(db, id);
  }
  const parse = () =>
    Promise.resolve(makeSession({ sessionId: "edit-only", toolUses: [] }));

  const result = await backfillDefinitionWriteHashes(db.prisma, {
    listTranscriptEntries: () => [entry("edit-only", parse)],
  });

  assert.equal(result.updated, 0);
  assert.equal(result.cleared, 1);
  assert.deepEqual(await storedRow(db, "edit-only"), {
    hashes: null,
    updatedAt: STARTED_AT,
  });
  assert.deepEqual(await owedIds(db), []);
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14348-backfill-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function openDb(dir: string): Promise<SqliteAgentDatabase> {
  const db = await openTestDb(dir, { now: () => NOW });
  cleanups.push(() => db.close());
  return db;
}

function importWithWrite(db: SqliteAgentDatabase, sessionId: string) {
  return db.importer.importSession(
    makeSession({
      sessionId,
      cwd: "/sandbox/project",
      startedAt: STARTED_AT,
      endedAt: STARTED_AT,
      toolUses: [WRITE],
    }),
    "claude"
  );
}

async function simulatePreUpgrade(db: SqliteAgentDatabase, sessionId: string) {
  await db.prisma.write(async (client) => {
    await client.session.update({
      where: { id: sessionId },
      data: { definitionWriteHashes: null, updatedAt: STARTED_AT },
      select: { id: true },
    });
    await client.definitionWriteBackfillOwed.createMany({
      data: [{ sessionId }],
    });
  });
}

function entry(
  sessionId: string,
  parse: BackfillTranscriptEntry["parse"]
): BackfillTranscriptEntry {
  return {
    filePath: `/transcripts/${sessionId}.jsonl`,
    sessionId,
    harness: Harness.Claude,
    parse,
  };
}

async function storedRow(db: SqliteAgentDatabase, sessionId: string) {
  const row = await db.prisma.client.session.findUniqueOrThrow({
    where: { id: sessionId },
    select: { definitionWriteHashes: true, updatedAt: true },
  });
  return { hashes: row.definitionWriteHashes, updatedAt: row.updatedAt };
}

async function owedIds(db: SqliteAgentDatabase): Promise<string[]> {
  const rows = await db.prisma.client.definitionWriteBackfillOwed.findMany({
    select: { sessionId: true },
    orderBy: { sessionId: "asc" },
  });
  return rows.map((row) => row.sessionId);
}
