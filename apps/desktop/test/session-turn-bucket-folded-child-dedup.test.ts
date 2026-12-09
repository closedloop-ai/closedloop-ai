import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { deriveSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import { fakeCollector, makeSession } from "./normalized-session-test-utils.js";

const ROOT_ID = "opencode-root-1";
const CHILD_ID = "opencode-child-1";
const CHILD_RAW_ID = "child-1";
const FOLDED_INSTANT = "2026-06-07T10:00:30.000Z";
const BATCH_SOURCE = "opencode-store";

function foldedRootMetadata(): string {
  return JSON.stringify({
    entrypoint: "opencode",
    messages: [],
    tokenSeries: [
      {
        timestamp: FOLDED_INSTANT,
        model: "test-model",
        input: 100,
        output: 50,
        subagentId: CHILD_RAW_ID,
      },
    ],
  });
}

function preFoldChildMetadata(): string {
  return JSON.stringify({
    entrypoint: "opencode",
    messages: [],
    tokenSeries: [
      {
        timestamp: FOLDED_INSTANT,
        model: "test-model",
        input: 100,
        output: 50,
      },
    ],
  });
}

function agentTurnsAcrossStore(store: ReadonlyMap<string, string>): number {
  let total = 0;
  for (const [sessionId, metadata] of store) {
    for (const row of deriveSessionTurnBuckets(sessionId, metadata, true)) {
      if (row.turnKind === "agent") {
        total += row.turnCount;
      }
    }
  }
  return total;
}

function foldedRootParse() {
  return makeSession({
    sessionId: ROOT_ID,
    entrypoint: "opencode",
    subagents: [
      {
        id: CHILD_RAW_ID,
        parentId: null,
        childSessionId: CHILD_ID,
        name: "worker",
        task: "worker",
        status: "completed",
        nativeSubagentId: CHILD_RAW_ID,
        toolUses: [],
        tokensByModel: {},
        tokenSeries: [],
      },
    ],
  });
}

describe("pre-fold OpenCode child rows and the sub-agent round-trip roll-up", () => {
  test("the surviving child row is pruned, so the day is corrected and not doubled", async () => {
    const store = new Map([
      [ROOT_ID, foldedRootMetadata()],
      [CHILD_ID, preFoldChildMetadata()],
    ]);
    assert.equal(agentTurnsAcrossStore(store), 2);

    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("opencode", {
          batch: true,
          sources: [BATCH_SOURCE],
          sessions: [foldedRootParse()],
        }),
      ],
      db: {
        listStaleRevisionSessions: () =>
          Promise.resolve([
            { id: ROOT_ID, harness: "opencode", status: "inactive" },
            { id: CHILD_ID, harness: "opencode", status: "inactive" },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: (sessionId) => {
          store.delete(sessionId);
          return Promise.resolve(true);
        },
      },
    });

    assert.equal(summary.deleted, 1);
    assert.equal(summary.errors, 0);
    assert.deepEqual([...store.keys()], [ROOT_ID]);
    assert.equal(agentTurnsAcrossStore(store), 1);
    assert.equal(summary.missingSource, 0);
  });

  test("a re-emitted orphan that came back as top level is never pruned", async () => {
    const deleted: string[] = [];
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("opencode", {
          batch: true,
          sources: [BATCH_SOURCE],
          sessions: [
            foldedRootParse(),
            makeSession({ sessionId: CHILD_ID, entrypoint: "opencode" }),
          ],
        }),
      ],
      db: {
        listStaleRevisionSessions: () =>
          Promise.resolve([
            { id: ROOT_ID, harness: "opencode", status: "inactive" },
            { id: CHILD_ID, harness: "opencode", status: "inactive" },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: (sessionId) => {
          deleted.push(sessionId);
          return Promise.resolve(true);
        },
      },
    });

    assert.deepEqual(deleted, []);
    assert.equal(summary.deleted, 0);
    assert.equal(summary.rebuilt, 2);
  });

  test("a child row that is not a stale terminal row is never pruned", async () => {
    const deleted: string[] = [];
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("opencode", {
          batch: true,
          sources: [BATCH_SOURCE],
          sessions: [foldedRootParse()],
        }),
      ],
      db: {
        listStaleRevisionSessions: () =>
          Promise.resolve([
            { id: ROOT_ID, harness: "opencode", status: "inactive" },
            { id: CHILD_ID, harness: "opencode", status: "running" },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: (sessionId) => {
          deleted.push(sessionId);
          return Promise.resolve(true);
        },
      },
    });

    assert.deepEqual(deleted, []);
    assert.equal(summary.skippedActive, 1);
  });

  test("ISS-8601: a WEDGED folded child is admitted, refused at the delete, and left stale", async () => {
    const now = new Date("2026-06-07T12:00:00.000Z");
    const wedged = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
    const deleteAttempts: string[] = [];
    const logged: string[] = [];
    const summary = await runDataRevisionRebuild({
      log: (message) => logged.push(message),
      collectors: [
        fakeCollector("opencode", {
          batch: true,
          sources: [BATCH_SOURCE],
          sessions: [foldedRootParse()],
        }),
      ],
      db: {
        now: () => now.toISOString(),
        listStaleRevisionSessions: () =>
          Promise.resolve([
            {
              id: ROOT_ID,
              harness: "opencode",
              status: "inactive",
              lastActivityAt: wedged,
            },
            {
              id: CHILD_ID,
              harness: "opencode",
              status: "running",
              lastActivityAt: wedged,
            },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: (sessionId) => {
          deleteAttempts.push(sessionId);
          return Promise.resolve(sessionId !== CHILD_ID);
        },
      },
    });

    assert.equal(
      summary.wedgedActiveAdmitted,
      1,
      "the wedged child is admitted by the bound"
    );
    assert.deepEqual(
      deleteAttempts,
      [CHILD_ID],
      "and it does reach the prune's delete"
    );
    assert.equal(
      summary.deleted,
      0,
      "but a refusal is never counted as a deletion"
    );
    assert.equal(
      logged.filter((m) => m.includes("deleted pre-fold subagent row")).length,
      0,
      "nor logged as one"
    );
    assert.equal(
      summary.missingSource,
      0,
      "and it is not stranded into the repair tail, which would stamp it current"
    );
  });

  test("a failed delete is counted and left stale so a later boot retries it", async () => {
    const logged: string[] = [];
    const summary = await runDataRevisionRebuild({
      collectors: [
        fakeCollector("opencode", {
          batch: true,
          sources: [BATCH_SOURCE],
          sessions: [foldedRootParse()],
        }),
      ],
      db: {
        listStaleRevisionSessions: () =>
          Promise.resolve([
            { id: ROOT_ID, harness: "opencode", status: "inactive" },
            { id: CHILD_ID, harness: "opencode", status: "inactive" },
          ]),
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.reject(new Error("db is locked")),
      },
      log: (message) => logged.push(message),
    });

    assert.equal(summary.deleted, 0);
    assert.equal(summary.errors, 1);
    assert.equal(summary.rebuilt, 1);
    assert.equal(summary.missingSource, 1);
    assert.ok(
      logged.some(
        (message) =>
          message.includes("folded-child cleanup failed") &&
          message.includes(CHILD_ID)
      ),
      `expected a folded-child cleanup failure log, got ${JSON.stringify(logged)}`
    );
  });
});
