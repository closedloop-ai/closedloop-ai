import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { SESSION_TIMESTAMP_EPOCH } from "../src/main/database/session-timestamp-form.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

const FROZEN_NOW_MS = Date.parse("2026-06-07T12:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

function hoursBeforeFrozenNow(n: number): string {
  return new Date(FROZEN_NOW_MS - n * HOUR_MS).toISOString();
}

async function revisionOf(
  db: Awaited<ReturnType<typeof openTestDb>>,
  sessionId: string
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { data_revision: number }[]
  >("SELECT data_revision FROM sessions WHERE id = $1", sessionId);
  return rows[0].data_revision;
}

describe("ISS-8601: the age bound admits a wedged row all the way to the stamp", () => {
  test("an `active` row silent for 48h is REBUILT and stamped, not merely selected", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss8601-wedged-"));
    const db = await openTestDb(dir);
    try {
      const sid = "wedged-active";
      const session = makeSession({ sessionId: sid });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE sessions SET data_revision = $1, status = 'active', last_activity_at = $2 WHERE id = $3",
        1,
        hoursBeforeFrozenNow(48),
        sid
      );

      const summary = await runDataRevisionRebuild({
        collectors: [
          fakeCollector("claude", {
            sources: ["/fake/wedged.jsonl"],
            parse: () => Promise.resolve([session]),
            sessionIdForSource: () => sid,
          }),
        ],
        db,
      });

      assert.equal(summary.wedgedActiveAdmitted, 1, "admitted, and counted");
      assert.equal(summary.skippedActive, 0, "not skipped");
      assert.equal(
        summary.raceSkipped,
        0,
        "and NOT refused by the in-tx guard"
      );
      assert.equal(summary.rebuilt, 1);
      assert.equal(
        await revisionOf(db, sid),
        effectiveDataRevision(),
        "the wedged row leaves the stale population"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an `active` row that is still live is skipped and left stale", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss8601-live-"));
    const db = await openTestDb(dir);
    try {
      const sid = "live-active";
      const session = makeSession({ sessionId: sid });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE sessions SET data_revision = $1, status = 'active', last_activity_at = $2 WHERE id = $3",
        1,
        hoursBeforeFrozenNow(1),
        sid
      );

      const summary = await runDataRevisionRebuild({
        collectors: [
          fakeCollector("claude", {
            sources: ["/fake/live.jsonl"],
            parse: () => Promise.resolve([session]),
            sessionIdForSource: () => sid,
          }),
        ],
        db,
      });

      assert.equal(summary.skippedActive, 1, "a live capture is still refused");
      assert.equal(summary.wedgedActiveAdmitted, 0);
      assert.equal(summary.rebuilt, 0);
      assert.equal(
        await revisionOf(db, sid),
        1,
        "left stale for ordinary import"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a row that REVIVES between selection and the transaction is refused", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss8601-revive-"));
    const db = await openTestDb(dir);
    try {
      const sid = "revived";
      const session = makeSession({ sessionId: sid });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE sessions SET data_revision = $1, status = 'active', last_activity_at = $2 WHERE id = $3",
        1,
        hoursBeforeFrozenNow(48),
        sid
      );

      const summary = await runDataRevisionRebuild({
        collectors: [
          fakeCollector("claude", {
            sources: ["/fake/revived.jsonl"],
            sessionIdForSource: () => sid,
            parse: async () => {
              await db.run(
                "UPDATE sessions SET last_activity_at = $1 WHERE id = $2",
                new Date(FROZEN_NOW_MS).toISOString(),
                sid
              );
              return [session];
            },
          }),
        ],
        db,
      });

      assert.equal(summary.wedgedActiveAdmitted, 1, "admitted at selection");
      assert.equal(summary.raceSkipped, 1, "and refused in the transaction");
      assert.equal(summary.rebuilt, 0);
      assert.equal(await revisionOf(db, sid), 1, "never stamped");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-8601: the clock is read across the db-host process boundary", () => {
  test("a `now()` that resolves a PROMISE still admits a wedged row", async () => {
    let rebuilt = 0;
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: ["/fake/proxy.jsonl"],
          sessionIdForSource: () => "proxied",
          parse: () => Promise.resolve([makeSession({ sessionId: "proxied" })]),
        }),
      ],
      db: {
        now: () => Promise.resolve(new Date(FROZEN_NOW_MS).toISOString()),
        listStaleRevisionSessions: () =>
          Promise.resolve([
            {
              id: "proxied",
              harness: "claude",
              status: "active",
              lastActivityAt: hoursBeforeFrozenNow(48),
            },
          ]),
        rebuildSessionFromParse: () => {
          rebuilt++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
      },
    });

    assert.equal(
      summary.wedgedActiveAdmitted,
      1,
      "an awaited clock classifies the row; an unawaited one calls it live"
    );
    assert.equal(rebuilt, 1, "and it reaches the rebuild");
  });

  test("a db with NO clock falls back and still fails closed on a missing anchor", async () => {
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: ["/fake/legacy.jsonl"],
          sessionIdForSource: () => "legacy",
          parse: () => Promise.resolve([makeSession({ sessionId: "legacy" })]),
        }),
      ],
      db: {
        listStaleRevisionSessions: () =>
          Promise.resolve([
            { id: "legacy", harness: "claude", status: "active" },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
    });

    assert.equal(summary.skippedActive, 1);
    assert.equal(summary.wedgedActiveAdmitted, 0);
  });
});

describe("ISS-8601: an admitted wedged row is never DELETED, and never sealed", () => {
  test("a refused delete is not counted, not logged, and leaves the row stale", async () => {
    const logs: string[] = [];
    let deleteCalls = 0;
    const summary = await runDataRevisionRebuild({
      log: (m) => logs.push(m),
      collectors: [
        fakeCollector("codex", {
          sources: ["/fake/burst.jsonl"],
          sessionIdForSource: () => "burst",
          isBurstArtifactSource: () => true,
          parse: () => Promise.resolve([]),
        }),
      ],
      db: {
        now: () => new Date(FROZEN_NOW_MS).toISOString(),
        listStaleRevisionSessions: () =>
          Promise.resolve([
            {
              id: "burst",
              harness: "codex",
              status: "active",
              lastActivityAt: hoursBeforeFrozenNow(48),
            },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => {
          deleteCalls++;
          return Promise.resolve(false);
        },
      },
    });

    assert.equal(deleteCalls, 1, "the delete was attempted");
    assert.equal(
      summary.deleted,
      0,
      "and NOT counted, because it did not happen"
    );
    assert.equal(
      logs.filter((m) => m.includes("deleted import artifact")).length,
      0,
      "and not logged as a deletion"
    );
    assert.equal(
      summary.missingSource,
      0,
      "it is not routed to the repair tail"
    );
  });
});

describe("ISS-8601: an in-flight import is never torn down", () => {
  test("a row still carrying the epoch DEFAULT is refused, not rebuilt", async () => {
    let rebuilt = 0;
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("claude", {
          sources: ["/fake/inflight.jsonl"],
          sessionIdForSource: () => "inflight",
          parse: () =>
            Promise.resolve([makeSession({ sessionId: "inflight" })]),
        }),
      ],
      db: {
        now: () => new Date(FROZEN_NOW_MS).toISOString(),
        listStaleRevisionSessions: () =>
          Promise.resolve([
            {
              id: "inflight",
              harness: "claude",
              status: "active",
              lastActivityAt: SESSION_TIMESTAMP_EPOCH,
            },
          ]),
        rebuildSessionFromParse: () => {
          rebuilt++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
      },
    });

    assert.equal(rebuilt, 0, "the in-flight row is never rebuilt");
    assert.equal(summary.wedgedActiveAdmitted, 0, "and never admitted");
    assert.equal(
      summary.skippedActive,
      1,
      "it fails closed like any unreadable anchor"
    );
  });
});

describe("ISS-8601: a wedged row is never sealed by the repair tail", () => {
  test("a wedged row that reaches the repair tail is withheld from the stamp", async () => {
    const stampedIds: string[] = [];
    const summary = await runDataRevisionRebuild({
      useStoredComponentInvocationRebuild: true,
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        now: () => new Date(FROZEN_NOW_MS).toISOString(),
        listStaleRevisionSessions: () =>
          Promise.resolve([
            {
              id: "wedged-tail",
              harness: "claude",
              status: "active",
              lastActivityAt: hoursBeforeFrozenNow(48),
            },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (sessionIds: string[]) =>
          Promise.resolve({
            attempted: sessionIds.length,
            committed: sessionIds.length,
            failed: 0,
            failedIds: [],
          }),
        rebuildComponentInvocationsFromStoredRows: (sessionId: string) => {
          stampedIds.push(sessionId);
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
      },
    });

    assert.equal(summary.wedgedActiveAdmitted, 1, "it was admitted");
    assert.equal(
      summary.missingSource,
      1,
      "and it really did reach the repair tail — otherwise this case proves nothing"
    );
    assert.deepEqual(
      stampedIds,
      [],
      "but the bridge that stamps unconditionally never sees it"
    );
  });
});
