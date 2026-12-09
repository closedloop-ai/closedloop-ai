import assert from "node:assert/strict";
import { test } from "vitest";
import { BatchResumeCursors } from "../src/main/collectors/engine/collector-manager-batch-resume.js";
import { sqliteBatchResumeCursorStore } from "./helpers/batch-resume-cursor-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const OPENCODE = "opencode";
const STORE_SOURCE = "/store.db";
const FINGERPRINT = "opencode.db:1000:512";
const CURRENT_PERSIST_VERSION = 2;

type CursorRow = {
  id: string;
  version: number | bigint;
  cursors: string;
};

test("ISS-9839: the batch resume cursor round-trips through the SQLite table", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    const store = sqliteBatchResumeCursorStore(prisma);
    const writer = new BatchResumeCursors({ store });
    await writer.noteImported(OPENCODE, STORE_SOURCE, "s1", FINGERPRINT);
    await writer.noteImported(OPENCODE, STORE_SOURCE, "s2", FINGERPRINT);
    await writer.flush();

    const rows = await db.query<CursorRow>(
      'SELECT "id", "version", "cursors" FROM "ingest_batch_resume_cursor"'
    );
    assert.equal(
      rows.rows.length,
      1,
      "the cursor is ONE whole-store row, never a row per source"
    );
    const row = rows.rows[0];
    assert.equal(Number(row?.version), CURRENT_PERSIST_VERSION);
    assert.deepEqual(JSON.parse(row?.cursors ?? "null"), {
      [`${OPENCODE} ${STORE_SOURCE}`]: {
        fingerprint: FINGERPRINT,
        sessionIds: ["s1", "s2"],
      },
    });

    const reader = new BatchResumeCursors({ store });
    assert.equal(
      await reader.isImported(OPENCODE, STORE_SOURCE, "s1", FINGERPRINT),
      true
    );
    assert.equal(
      await reader.isImported(OPENCODE, STORE_SOURCE, "s3", FINGERPRINT),
      false
    );
  } finally {
    await close();
  }
});

test("ISS-9839: a stored cursor written under a different format version is discarded WHOLESALE", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    const store = sqliteBatchResumeCursorStore(prisma);
    await store.write({
      version: CURRENT_PERSIST_VERSION + 1,
      cursors: JSON.stringify({
        [`${OPENCODE} ${STORE_SOURCE}`]: {
          fingerprint: FINGERPRINT,
          sessionIds: ["s1", "s2"],
        },
        [`${OPENCODE} /other.db`]: {
          fingerprint: FINGERPRINT,
          sessionIds: ["s3"],
        },
      }),
    });

    const reported: string[] = [];
    const loaded = new BatchResumeCursors({
      store,
      log: (message) => reported.push(message),
    });
    assert.equal(
      await loaded.size(),
      0,
      "a foreign format version discards every source, not the ones it can still parse"
    );
    for (const [source, sessionId] of [
      [STORE_SOURCE, "s1"],
      [STORE_SOURCE, "s2"],
      ["/other.db", "s3"],
    ] as const) {
      assert.equal(
        await loaded.isImported(OPENCODE, source, sessionId, FINGERPRINT),
        false,
        `no session recorded under the foreign version may fast-forward (${source} ${sessionId})`
      );
    }
    assert.deepEqual(
      reported,
      [],
      "a format change across an upgrade is expected, not corruption, so it is silent"
    );

    await loaded.noteImported(OPENCODE, STORE_SOURCE, "s9", FINGERPRINT);
    await loaded.flush();
    const rows = await db.query<CursorRow>(
      'SELECT "id", "version", "cursors" FROM "ingest_batch_resume_cursor"'
    );
    assert.equal(rows.rows.length, 1);
    assert.equal(Number(rows.rows[0]?.version), CURRENT_PERSIST_VERSION);
    assert.deepEqual(JSON.parse(rows.rows[0]?.cursors ?? "null"), {
      [`${OPENCODE} ${STORE_SOURCE}`]: {
        fingerprint: FINGERPRINT,
        sessionIds: ["s9"],
      },
    });
  } finally {
    await close();
  }
});

test("ISS-9839: byteLength reports the stored payload's size in BYTES, and nothing when no cursor is stored", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = sqliteBatchResumeCursorStore(prisma);
    assert.equal(
      await store.byteLength(),
      null,
      "an absent cursor is `null`, never 0 — the load path tells the two apart"
    );

    const cursors = JSON.stringify({
      "opencode /ünïcödé-store.db": {
        fingerprint: FINGERPRINT,
        sessionIds: ["s1"],
      },
    });
    await store.write({ version: CURRENT_PERSIST_VERSION, cursors });
    assert.equal(await store.byteLength(), Buffer.byteLength(cursors, "utf8"));
    assert.ok(
      Buffer.byteLength(cursors, "utf8") > cursors.length,
      "the fixture must actually contain multi-byte characters, or this proves nothing"
    );
  } finally {
    await close();
  }
});
