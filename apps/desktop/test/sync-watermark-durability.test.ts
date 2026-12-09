import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { NORMALIZED_PR_LINK_METHOD } from "../src/main/database/pr-link-maintenance.js";
import {
  advanceSessionSyncWatermark,
  sessionSyncWatermarkTarget,
} from "../src/main/database/session-sync-watermark.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";
import {
  selectedSince,
  updatedAtOf,
} from "./session-sync-cursor-test-utils.js";

const SESSION_ID = "iss8758-session";
const LIVE_FILE_MTIME_MS = Date.parse("2026-06-07T11:59:00.000Z");
const FIRST_IMPORT_AT = "2026-06-07T12:00:00.000Z";
const FIRST_IMPORT_TIE_BREAK = "2026-06-07T12:00:00.001Z";
const BLOCKED_IMPORT_AT = "2026-06-07T12:01:00.000Z";
const RETRY_IMPORT_AT = "2026-06-07T12:02:00.000Z";
const SETTLED_REIMPORT_AT = "2026-06-07T12:03:00.000Z";
const APPENDED_TURN_AT = "2026-06-07T10:02:00.000Z";

const BLOCK_WATERMARK_TRIGGER = "iss8758_block_watermark_advance";
const BLOCK_LINK_DELETE_TRIGGER = "iss8758_block_link_delete";
const BLOCK_PR_LINK_INSERT_TRIGGER = "iss8758_block_pr_link_insert";
const EVENTS = "events";
const ARTIFACT_LINKS = "session_artifact_links";
const INVOCATIONS = "agent_component_invocations";
const UNORDERABLE_CLOCK = "not-a-timestamp";
const MAX_FOUR_DIGIT_YEAR_CLOCK = "9999-12-31T23:59:59.999Z";
const NEAR_MAX_FOUR_DIGIT_YEAR_CLOCK = "9999-12-31T23:59:59.998Z";

type Db = SqliteAgentDatabase;

type SeededState = {
  skipped: boolean;
  updatedAt: string;
  owedToCloud: string[];
};

type BlockedImportState = {
  incomplete: boolean | undefined;
  failedGroups: readonly string[] | undefined;
  updatedAt: string;
};

function liveSession(): NormalizedSession {
  return makePopulatedSession({
    sessionId: SESSION_ID,
    fileModifiedAt: LIVE_FILE_MTIME_MS,
    toolUses: [
      {
        id: "toolu_read_1",
        providerToolUseId: "toolu_read_1",
        name: "Read",
        kind: "builtin",
        timestamp: "2026-06-07T10:00:01.000Z",
      },
    ],
  });
}

function terminalSession(): NormalizedSession {
  return { ...liveSession(), fileModifiedAt: null };
}

function prLinkedSession(): NormalizedSession {
  const base = liveSession();
  return {
    ...base,
    artifacts: {
      ...base.artifacts,
      prs: [{ number: "8758", repo: "closedloop-ai/closedloop-ai" }],
    },
  };
}

function withAppendedTurn(session: NormalizedSession): NormalizedSession {
  return {
    ...session,
    turnDurations: [{ durationMs: 4200, timestamp: APPENDED_TURN_AT }],
  };
}

function write(db: Db, sql: string, ...params: unknown[]): Promise<unknown> {
  return db.prisma.write((client) => client.$executeRawUnsafe(sql, ...params));
}

function countRows(db: Db, table: string): Promise<number> {
  return db.prisma.client
    .$queryRawUnsafe<{ n: number }[]>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE session_id = $1`,
      SESSION_ID
    )
    .then((rows) => Number(rows[0]?.n ?? 0));
}

function clearRows(db: Db, table: string): Promise<unknown> {
  return write(db, `DELETE FROM ${table} WHERE session_id = $1`, SESSION_ID);
}

async function withDb(
  run: (db: Db, setClock: (at: string) => void) => Promise<void>
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8758-"));
  let clock = FIRST_IMPORT_AT;
  const db = await openTestDb(
    dir,
    { now: () => clock },
    { allowImportFailures: true }
  );
  try {
    await run(db, (at: string) => {
      clock = at;
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function seedDeliveredSession(
  db: Db,
  session: NormalizedSession = liveSession()
): Promise<SeededState> {
  const result = await db.importer.importSession(session, "claude");
  return {
    skipped: result.skipped,
    updatedAt: await updatedAtOf(db, SESSION_ID),
    owedToCloud: await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
  };
}

async function importWithWatermarkBlocked(
  db: Db,
  setClock: (at: string) => void,
  input: NormalizedSession
): Promise<BlockedImportState> {
  await write(
    db,
    `CREATE TRIGGER ${BLOCK_WATERMARK_TRIGGER}
     BEFORE UPDATE OF updated_at ON sessions
     FOR EACH ROW WHEN NEW.id = '${SESSION_ID}' AND NEW.updated_at IS NOT OLD.updated_at
     BEGIN SELECT RAISE(ABORT, 'ISS-8758 injected watermark failure'); END`
  );
  setClock(BLOCKED_IMPORT_AT);
  const blocked = await db.importer.importSession(input, "claude");
  await write(db, `DROP TRIGGER ${BLOCK_WATERMARK_TRIGGER}`);
  return {
    incomplete: blocked.incomplete,
    failedGroups: blocked.failedGroups,
    updatedAt: await updatedAtOf(db, SESSION_ID),
  };
}

function blockedBy(group: string): BlockedImportState {
  return {
    incomplete: true,
    failedGroups: [group],
    updatedAt: FIRST_IMPORT_AT,
  };
}

const DELIVERED_SEED: SeededState = {
  skipped: false,
  updatedAt: FIRST_IMPORT_AT,
  owedToCloud: [],
};

test("ISS-8758: an event append survives a failed watermark write and re-arms the cursor on the next import", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    const eventsBefore = await countRows(db, EVENTS);
    const appended = withAppendedTurn(liveSession());

    assert.deepEqual(
      await importWithWatermarkBlocked(db, setClock, appended),
      blockedBy("events")
    );
    assert.equal(
      await countRows(db, EVENTS),
      eventsBefore,
      "the appended event rolled back WITH the bump — an event that commits without its bump is unrecoverable"
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(appended, "claude");

    assert.equal(
      await countRows(db, EVENTS),
      eventsBefore + 1,
      "the retry re-derives the append"
    );
    assert.equal(await updatedAtOf(db, SESSION_ID), RETRY_IMPORT_AT);
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session after the retry"
    );
  });
});

test("ISS-8758: an artifact-link change survives a failed watermark write and re-arms the cursor on the next import", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    assert.equal(
      await countRows(db, ARTIFACT_LINKS),
      1,
      "precondition: the fixture owns a branch link"
    );
    await clearRows(db, ARTIFACT_LINKS);

    assert.deepEqual(
      await importWithWatermarkBlocked(db, setClock, liveSession()),
      blockedBy("artifact_links")
    );
    assert.equal(
      await countRows(db, ARTIFACT_LINKS),
      0,
      "the re-derived link rolled back WITH the bump"
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(liveSession(), "claude");

    assert.equal(await countRows(db, ARTIFACT_LINKS), 1);
    assert.equal(await updatedAtOf(db, SESSION_ID), RETRY_IMPORT_AT);
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session after the retry"
    );
  });
});

test("ISS-8758: an invocation-set change survives a failed watermark write and re-arms the cursor on the next import", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    assert.equal(
      await countRows(db, INVOCATIONS),
      1,
      "precondition: the fixture owns one invocation"
    );
    await clearRows(db, INVOCATIONS);

    assert.deepEqual(
      await importWithWatermarkBlocked(db, setClock, liveSession()),
      blockedBy("component_invocations")
    );
    assert.equal(
      await countRows(db, INVOCATIONS),
      0,
      "the re-materialized invocation rolled back WITH the bump"
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(liveSession(), "claude");

    assert.equal(await countRows(db, INVOCATIONS), 1);
    assert.equal(await updatedAtOf(db, SESSION_ID), RETRY_IMPORT_AT);
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session after the retry"
    );
  });
});

test("ISS-8758: an event append on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);

    await db.importer.importSession(withAppendedTurn(liveSession()), "claude");

    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_TIE_BREAK,
      "a tie must step forward one millisecond, not write the stored value back"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the tied-top NOT IN exclusion makes an unmoved watermark permanently unselectable"
    );
  });
});

test("ISS-8758: an artifact-link change on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    await clearRows(db, ARTIFACT_LINKS);

    await db.importer.importSession(liveSession(), "claude");

    assert.equal(await countRows(db, ARTIFACT_LINKS), 1);
    assert.equal(await updatedAtOf(db, SESSION_ID), FIRST_IMPORT_TIE_BREAK);
    assert.deepEqual(await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]), [
      SESSION_ID,
    ]);
  });
});

test("ISS-8758: an invocation-set change on the stored watermark's own timestamp still leaves the session selectable", async () => {
  await withDb(async (db) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    await clearRows(db, INVOCATIONS);

    await db.importer.importSession(liveSession(), "claude");

    assert.equal(await countRows(db, INVOCATIONS), 1);
    assert.equal(await updatedAtOf(db, SESSION_ID), FIRST_IMPORT_TIE_BREAK);
    assert.deepEqual(await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]), [
      SESSION_ID,
    ]);
  });
});

test("ISS-8758: the tie step is once, not per pass — a settled re-import on a later clock leaves the watermark pinned", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredSession(db), DELIVERED_SEED);
    const appended = withAppendedTurn(liveSession());
    await db.importer.importSession(appended, "claude");
    assert.equal(await updatedAtOf(db, SESSION_ID), FIRST_IMPORT_TIE_BREAK);

    setClock(SETTLED_REIMPORT_AT);
    const settled = await db.importer.importSession(appended, "claude");

    assert.equal(settled.skipped, true, "the repeat writes nothing durable");
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_TIE_BREAK,
      "the watermark must stay pinned to the append, not advance to the repeat's clock"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_TIE_BREAK, [SESSION_ID]),
      [],
      "a settled session must not be re-selected — that is the update loop"
    );
  });
});

test("ISS-8758: a PR-owned link change bumps the watermark that an artifact-links-only fingerprint would miss", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedDeliveredSession(db, prLinkedSession()),
      DELIVERED_SEED
    );
    await write(
      db,
      `DELETE FROM ${ARTIFACT_LINKS} WHERE session_id = $1 AND method = $2`,
      SESSION_ID,
      NORMALIZED_PR_LINK_METHOD
    );
    const branchLinksBefore = await countRows(db, ARTIFACT_LINKS);

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(prLinkedSession(), "claude");

    assert.equal(
      await countRows(db, ARTIFACT_LINKS),
      branchLinksBefore + 1,
      "the pull-requests phase must restore its own link"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      RETRY_IMPORT_AT,
      "a PR-only link change is watermark-worthy — an artifact-links-only partition would miss it"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session"
    );
  });
});

test("ISS-8758: a failed artifact-links group still lets the pull-requests phase detect and bump its own link change", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedDeliveredSession(db, prLinkedSession()),
      DELIVERED_SEED
    );
    await write(
      db,
      `DELETE FROM ${ARTIFACT_LINKS} WHERE session_id = $1 AND method = $2`,
      SESSION_ID,
      NORMALIZED_PR_LINK_METHOD
    );

    await write(
      db,
      `CREATE TRIGGER ${BLOCK_LINK_DELETE_TRIGGER}
       BEFORE DELETE ON ${ARTIFACT_LINKS}
       FOR EACH ROW WHEN OLD.session_id = '${SESSION_ID}'
       BEGIN SELECT RAISE(ABORT, 'ISS-8758 injected artifact-links failure'); END`
    );
    setClock(RETRY_IMPORT_AT);
    const partial = await db.importer.importSession(
      prLinkedSession(),
      "claude"
    );
    await write(db, `DROP TRIGGER ${BLOCK_LINK_DELETE_TRIGGER}`);

    assert.deepEqual(
      partial.failedGroups,
      ["artifact_links"],
      "only the artifact-links group may fail — the pull-requests group must still run"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      RETRY_IMPORT_AT,
      "the surviving phase's own link change must still reach the cursor"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session"
    );
  });
});

test("ISS-8758/ISS-8905: a failed pull-requests group leaves neither a durable teardown nor an unbumped change behind", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(
      await seedDeliveredSession(db, prLinkedSession()),
      DELIVERED_SEED
    );
    const prLinksSeeded = await countRows(db, ARTIFACT_LINKS);

    await write(
      db,
      `CREATE TRIGGER ${BLOCK_PR_LINK_INSERT_TRIGGER}
       BEFORE INSERT ON ${ARTIFACT_LINKS}
       FOR EACH ROW WHEN NEW.session_id = '${SESSION_ID}'
         AND NEW.method = '${NORMALIZED_PR_LINK_METHOD}'
       BEGIN SELECT RAISE(ABORT, 'ISS-8758 injected pull-requests failure'); END`
    );
    setClock(RETRY_IMPORT_AT);
    const partial = await db.importer.importSession(
      prLinkedSession(),
      "claude"
    );
    await write(db, `DROP TRIGGER ${BLOCK_PR_LINK_INSERT_TRIGGER}`);

    assert.deepEqual(
      partial.failedGroups,
      ["pull_requests"],
      "only the pull-requests group may fail — the artifact-links group owns no part of this slice"
    );
    assert.equal(
      await countRows(db, ARTIFACT_LINKS),
      prLinksSeeded,
      "the PR-owned link is still there: the failed group rolled its own teardown back"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_AT,
      "no durable change survived the failure, so no bump is owed and none is lost"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [],
      "an unchanged session must not be re-selected"
    );
  });
});

test("ISS-8758: the stored-row invocation rebuild advances the watermark off a tie, not just the import path", async () => {
  await withDb(async (db) => {
    assert.deepEqual(
      await seedDeliveredSession(db, terminalSession()),
      DELIVERED_SEED
    );
    await clearRows(db, INVOCATIONS);

    const rebuilt = await db.rebuildComponentInvocationsFromStoredRows(
      SESSION_ID,
      effectiveDataRevision() + 1
    );

    assert.equal(rebuilt.needsResync, true, "the invocation set changed");
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_TIE_BREAK,
      "the rebuild path must take the same tie step as the import path"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the rebuilt session must re-enter the incremental cursor"
    );
  });
});

test("ISS-8758: the watermark target always moves strictly past the stored value, and never persists an unorderable one", () => {
  assert.equal(
    sessionSyncWatermarkTarget(RETRY_IMPORT_AT, FIRST_IMPORT_AT),
    RETRY_IMPORT_AT,
    "a stored value behind the clock advances to the clock"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, null),
    FIRST_IMPORT_AT,
    "an absent stored value advances to the clock"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, FIRST_IMPORT_AT),
    FIRST_IMPORT_TIE_BREAK,
    "a tie steps to the next representable millisecond"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, RETRY_IMPORT_AT),
    "2026-06-07T12:02:00.001Z",
    "a value already AHEAD of the clock — a live-hook bump, or an earlier phase of this same pass — still steps, so a cursor that already observed the row there re-selects it"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, NEAR_MAX_FOUR_DIGIT_YEAR_CLOCK),
    MAX_FOUR_DIGIT_YEAR_CLOCK,
    "the last step that stays inside the four-digit-year form is still taken"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, MAX_FOUR_DIGIT_YEAR_CLOCK),
    null,
    "at the year-10000 boundary there is no orderable successor, so no write is authorized"
  );
  assert.equal(
    sessionSyncWatermarkTarget(FIRST_IMPORT_AT, UNORDERABLE_CLOCK),
    null,
    "a stored value the column's ordering cannot compare authorizes no write either"
  );
});

test("ISS-8758: an unadvanceable watermark is LEFT ALONE — the advance issues no UPDATE at all", async () => {
  for (const stored of [MAX_FOUR_DIGIT_YEAR_CLOCK, UNORDERABLE_CLOCK]) {
    const written: RecordedWrite[] = [];
    await advanceSessionSyncWatermark(
      recordingTx(stored, written),
      SESSION_ID,
      FIRST_IMPORT_AT
    );

    assert.deepEqual(
      written,
      [],
      `a stored ${stored} must leave the column untouched, not be overwritten with a value that sorts below it`
    );
  }

  const advanced: RecordedWrite[] = [];
  await advanceSessionSyncWatermark(
    recordingTx(FIRST_IMPORT_AT, advanced),
    SESSION_ID,
    FIRST_IMPORT_AT
  );

  assert.deepEqual(advanced, [
    {
      sql: "UPDATE sessions SET updated_at = $1 WHERE id = $2",
      params: [FIRST_IMPORT_TIE_BREAK, SESSION_ID],
    },
  ]);
});

type RecordedWrite = { sql: string; params: unknown[] };

type WatermarkTx = Parameters<typeof advanceSessionSyncWatermark>[0];

function recordingTx(
  storedUpdatedAt: string | null,
  written: RecordedWrite[]
): WatermarkTx {
  return {
    $queryRawUnsafe: (() =>
      Promise.resolve([
        { updated_at: storedUpdatedAt },
      ])) as unknown as WatermarkTx["$queryRawUnsafe"],
    $executeRawUnsafe: ((sql: string, ...params: unknown[]) => {
      written.push({ sql, params });
      return Promise.resolve(1);
    }) as unknown as WatermarkTx["$executeRawUnsafe"],
  };
}
