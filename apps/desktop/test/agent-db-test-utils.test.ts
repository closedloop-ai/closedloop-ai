import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { isImportFailureLogLine } from "../src/main/database/import-log-messages.js";
import { assertStoreIntegrity, openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const INTEGRITY_MESSAGE_RE = /teardown integrity check/;
const OFFENDING_TABLE_RE = /agents/;
const SWALLOWED_FAILURE_RE = /swallowed \d+ import failure/;
const EVENTS_GROUP_FAILED_RE = /sqlite import events failed for /;

function strandOrphanAgentRow(
  db: Awaited<ReturnType<typeof openTestDb>>
): Promise<void> {
  return db.prisma.write(async (client) => {
    await client.$executeRawUnsafe("PRAGMA foreign_keys=OFF");
    await client.$executeRawUnsafe(
      "INSERT INTO agents (id, session_id, status) VALUES ($1, $2, 'completed')",
      "iss5100-orphan-agent",
      "iss5100-no-such-session"
    );
    await client.$executeRawUnsafe("PRAGMA foreign_keys=ON");
  });
}

test("close() throws on a store with a dangling foreign-key row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5100-fk-"));
  const db = await openTestDb(dir);
  try {
    await strandOrphanAgentRow(db);
  } finally {
    await assert.rejects(
      () => db.close(),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, INTEGRITY_MESSAGE_RE);
        assert.match(error.message, OFFENDING_TABLE_RE);
        return true;
      },
      "a dangling agents.session_id must fail teardown"
    );
    await rm(dir, { recursive: true, force: true });
  }
});

test("close() drains queued writes before the integrity check", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5100-fk-"));
  const db = await openTestDb(dir);
  try {
    const pending = strandOrphanAgentRow(db).catch(() => undefined);
    await assert.rejects(
      () => db.close(),
      INTEGRITY_MESSAGE_RE,
      "a write queued at close() time must be drained before the check"
    );
    await pending;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("close() is silent on a clean store", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5100-fk-"));
  const db = await openTestDb(dir);
  try {
    await assertStoreIntegrity(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("skipIntegrityCheck opts a deliberate-orphan test out of the gate", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5100-fk-"));
  const db = await openTestDb(dir, undefined, { skipIntegrityCheck: true });
  try {
    await strandOrphanAgentRow(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

function breakEventsGroup(
  db: Awaited<ReturnType<typeof openTestDb>>
): Promise<void> {
  return db.prisma.write(async (client) => {
    await client.$executeRawUnsafe(
      "ALTER TABLE events RENAME TO events_iss5101_hidden"
    );
  });
}

test("close() throws when an import swallowed a group failure, quoting the line", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5101-sentinel-"));
  const forwarded: string[] = [];
  const db = await openTestDb(dir, {
    log: (message) => forwarded.push(message),
  });
  try {
    await breakEventsGroup(db);
    const result = await db.importer.importSession(
      makePopulatedSession(),
      "claude"
    );
    assert.equal(result.incomplete, true, "the runtime swallowed the failure");
  } finally {
    await assert.rejects(
      () => db.close(),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, SWALLOWED_FAILURE_RE);
        assert.match(error.message, EVENTS_GROUP_FAILED_RE);
        return true;
      },
      "a swallowed import-group failure must fail teardown"
    );
    await rm(dir, { recursive: true, force: true });
  }
  assert.ok(
    forwarded.some((line) => EVENTS_GROUP_FAILED_RE.test(line)),
    "the caller-provided log still receives the failure line"
  );
});

test("allowImportFailures suppresses the sentinel for a failure-subject test", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5101-sentinel-"));
  const db = await openTestDb(dir, undefined, { allowImportFailures: true });
  try {
    await breakEventsGroup(db);
    const result = await db.importer.importSession(
      makePopulatedSession(),
      "claude"
    );
    assert.equal(result.incomplete, true);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the matcher covers the failure family but not the FEA-2027 skip line", () => {
  assert.ok(isImportFailureLogLine("sqlite importSession failed for s1: boom"));
  assert.ok(
    isImportFailureLogLine("sqlite import token_usage failed for s1: boom")
  );
  assert.ok(
    isImportFailureLogLine(
      "sqlite import revision_seal did not complete for s1; row left at pending revision to re-heal on rebuild"
    )
  );
  assert.ok(
    !isImportFailureLogLine(
      "sqlite import: skipping s1 — unsafe token count (overflow); nothing written"
    )
  );
});

test("a clean import leaves close() silent under the sentinel", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5101-sentinel-"));
  const db = await openTestDb(dir);
  try {
    const result = await db.importer.importSession(
      makePopulatedSession(),
      "claude"
    );
    assert.equal(result.incomplete, undefined);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
