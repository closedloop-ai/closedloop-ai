import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { persistLocalFrustration } from "../src/main/database/sync-source-frustration-writeback.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION_IDS = ["sess-frustration-a", "sess-frustration-b"] as const;
const MISSING_SESSION_ID = "sess-frustration-deleted-mid-poll";

const CONTROL_SENTINEL = -1;

const METADATA_BLOB = JSON.stringify({
  note: "the raw blob ISS-6119 strips on the way in",
  padding: "m".repeat(2048),
});

const QUOTE = String.raw`[\`"]?`;
const SESSIONS_TABLE = `${QUOTE}(?:main${QUOTE}\\.${QUOTE})?sessions${QUOTE}(?![\\w])`;
const SESSIONS_READ_RE = new RegExp(String.raw`from\s+${SESSIONS_TABLE}`, "i");
const SESSIONS_UPDATE_RE = new RegExp(
  String.raw`update\s+${SESSIONS_TABLE}`,
  "i"
);
const RETURNING_RE = /\breturning\b/i;
const METADATA_COLUMN_RE = /\bmetadata\b/i;

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

type StoredFrustration = { raw: number | null; version: number | null };

type SpiedContext = {
  captured: CapturedStatement[];
  source: ReturnType<typeof createSqliteSessionSyncSource>;
  armSpy: () => Promise<CapturedStatement[]>;
  readFrustration: (id: string) => Promise<StoredFrustration>;
  clearFrustration: () => Promise<void>;
  persist: (
    sessions: readonly Parameters<typeof persistLocalFrustration>[1][number][]
  ) => Promise<void>;
};

async function withSpiedSyncSource<T>(
  run: (context: SpiedContext) => Promise<T>
): Promise<T> {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    for (const id of SESSION_IDS) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO sessions (id, status, started_at, updated_at, ended_at, metadata)
           VALUES (?, ?, ?, ?, ?, ?)`,
          id,
          SESSION_STATUS.INACTIVE,
          "2026-08-13T00:00:00.000Z",
          "2026-08-13T06:00:00.000Z",
          "2026-08-13T05:00:00.000Z",
          METADATA_BLOB
        )
      );
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO events (id, session_id, event_type, created_at, summary)
           VALUES (?, ?, ?, ?, ?)`,
          `${id}-evt-1`,
          id,
          "UserPromptSubmit",
          "2026-08-13T00:10:00.000Z",
          "this is broken again, please fix it"
        )
      );
    }
    return await run({
      captured,
      source: createSqliteSessionSyncSource(prisma),
      armSpy: async () => {
        captured.length = 0;
        await prisma.write((client) =>
          client.session.update({
            where: { id: SESSION_IDS[0] },
            data: { frustrationRaw: CONTROL_SENTINEL },
          })
        );
        const control = [...captured];
        captured.length = 0;
        return control;
      },
      readFrustration: async (id) => {
        const row = await prisma.read((reader) =>
          reader.session.findUnique({
            where: { id },
            select: { frustrationRaw: true, frustrationScoreVersion: true },
          })
        );
        return {
          raw: row?.frustrationRaw ?? null,
          version: row?.frustrationScoreVersion ?? null,
        };
      },
      clearFrustration: async () => {
        await prisma.write((client) =>
          client.$executeRawUnsafe(
            "UPDATE sessions SET frustration_raw = NULL, frustration_score_version = NULL"
          )
        );
      },
      persist: (sessions) => persistLocalFrustration(prisma, sessions),
    });
  } finally {
    await close();
  }
}

test("ISS-6273: the frustration write-back returns no columns on the read path", async () => {
  await withSpiedSyncSource(
    async ({ captured, source, armSpy, readFrustration }) => {
      const control = await armSpy();
      const controlUpdates = control.filter((statement) =>
        SESSIONS_UPDATE_RE.test(statement.sql)
      );
      assert.equal(
        controlUpdates.length,
        1,
        `the spy captures a writer-side sessions UPDATE, so an absent one is a real absence — got: ${JSON.stringify(control.map((s) => s.sql))}`
      );
      assert.match(
        controlUpdates[0].sql,
        RETURNING_RE,
        "and it captures the RETURNING clause the absence assertions look for"
      );
      assert.match(
        controlUpdates[0].sql,
        METADATA_COLUMN_RE,
        "and a wide RETURNING really does carry `metadata` on this schema"
      );

      const sessions = await source.loadSyncedSessions(
        [...SESSION_IDS],
        emptyAttributionCache()
      );
      assert.equal(
        sessions.length,
        SESSION_IDS.length,
        "both sessions hydrated"
      );

      const stored = await readFrustration(SESSION_IDS[0]);
      assert.notEqual(
        stored.raw,
        CONTROL_SENTINEL,
        "the write-back replaced the control sentinel — it ran on this call"
      );

      assert.ok(
        captured.some((statement) => SESSIONS_READ_RE.test(statement.sql)),
        "the spy also observed the read path's own `sessions` reads"
      );

      const updates = captured.filter((statement) =>
        SESSIONS_UPDATE_RE.test(statement.sql)
      );
      assert.deepEqual(
        updates.map((statement) => statement.sql),
        [],
        "no `sessions` UPDATE reaches the row-returning path — a discarded write-back must not RETURN"
      );

      const returningMetadata = captured.filter(
        (statement) =>
          RETURNING_RE.test(statement.sql) &&
          METADATA_COLUMN_RE.test(statement.sql)
      );
      assert.deepEqual(
        returningMetadata.map((statement) => statement.sql),
        [],
        "nothing on the read path RETURNs `metadata` — the blob ISS-6119 strips is not handed back"
      );
    }
  );
});

test("ISS-6273: the write-back still persists the frustration cache for every session", async () => {
  await withSpiedSyncSource(async ({ source, readFrustration }) => {
    const sessions = await source.loadSyncedSessions(
      [...SESSION_IDS],
      emptyAttributionCache()
    );
    assert.equal(sessions.length, SESSION_IDS.length, "both sessions hydrated");

    for (const session of sessions) {
      const stored = await readFrustration(session.externalSessionId);
      assert.equal(
        stored.raw,
        session.frustrationRaw,
        `${session.externalSessionId} cached the payload's frustrationRaw`
      );
      assert.equal(
        stored.version,
        session.frustrationScoreVersion,
        `${session.externalSessionId} cached the payload's scorer version`
      );
      assert.equal(
        typeof stored.raw,
        "number",
        "the cached signal is a real number, not a NULL left by a skipped write"
      );
    }
  });
});

test("ISS-6273: a session deleted mid-poll no longer aborts the rest of the write-back", async () => {
  await withSpiedSyncSource(
    async ({ source, persist, readFrustration, clearFrustration }) => {
      const sessions = await source.loadSyncedSessions(
        [...SESSION_IDS],
        emptyAttributionCache()
      );
      const survivor = sessions.find(
        (session) => session.externalSessionId === SESSION_IDS[1]
      );
      assert.ok(survivor, "the surviving session hydrated");

      await clearFrustration();
      assert.equal(
        (await readFrustration(SESSION_IDS[1])).raw,
        null,
        "the cache starts empty, so a pass-through cannot be mistaken for a write"
      );

      await persist([
        { ...survivor, externalSessionId: MISSING_SESSION_ID },
        survivor,
      ]);

      const stored = await readFrustration(SESSION_IDS[1]);
      assert.equal(
        stored.raw,
        survivor.frustrationRaw,
        "the session AFTER the missing one still got its cache written"
      );
      assert.equal(
        (await readFrustration(MISSING_SESSION_ID)).raw,
        null,
        "and nothing was conjured for the id that has no row"
      );
    }
  );
});

test("ISS-6273: a session with no frustration signal is filtered out, not written as null", async () => {
  await withSpiedSyncSource(
    async ({ source, persist, readFrustration, clearFrustration }) => {
      const sessions = await source.loadSyncedSessions(
        [...SESSION_IDS],
        emptyAttributionCache()
      );
      const withoutRaw = sessions.find(
        (session) => session.externalSessionId === SESSION_IDS[0]
      );
      const withoutVersion = sessions.find(
        (session) => session.externalSessionId === SESSION_IDS[1]
      );
      assert.ok(withoutRaw, "the missing-`frustrationRaw` case hydrated");
      assert.ok(
        withoutVersion,
        "the missing-`frustrationScoreVersion` case hydrated"
      );

      await clearFrustration();
      await persist([
        { ...withoutRaw, frustrationRaw: null },
        { ...withoutVersion, frustrationScoreVersion: null },
      ]);

      for (const id of SESSION_IDS) {
        assert.deepEqual(
          await readFrustration(id),
          { raw: null, version: null },
          `${id}: an unscored session is skipped entirely — neither column is written, no fabricated value`
        );
      }
    }
  );
});
