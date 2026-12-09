import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { fakeCollector } from "./normalized-session-test-utils.js";

describe("missing-source analytics repair and the data_revision stamp gate", () => {
  test("missing-source sessions recompute analytics and use the stored bridge", async () => {
    const rebuilt: Array<{ sessionId: string; revision: number }> = [];
    const recomputed: string[][] = [];
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "missing-source", harness: "claude", status: "inactive" },
          { id: "still-running", harness: "claude", status: "running" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: (sessionId, revision) => {
          rebuilt.push({ sessionId, revision });
          return Promise.resolve({
            rebuilt: true,
            activeRace: false,
            needsResync: true,
          });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (sessionIds) => {
          recomputed.push(sessionIds);
          return Promise.resolve({
            attempted: sessionIds.length,
            committed: sessionIds.length,
            failed: 0,
          });
        },
      },
      parseSource: () => {
        throw new Error("missing source must not be parsed");
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.deepEqual(rebuilt, [
      { sessionId: "missing-source", revision: effectiveDataRevision() },
    ]);
    assert.deepEqual(recomputed, [["missing-source"]]);
    assert.equal(result.rebuilt, 1);
    assert.equal(result.skippedActive, 1);
    assert.equal(result.missingSource, 1);
    assert.equal(result.missingSourceRollupsRecomputed, 1);
    assert.deepEqual(result.changedSessionIds, ["missing-source"]);
  });

  test("a failed missing-source analytics repair withholds the stored revision stamp", async () => {
    let storedBridgeCalls = 0;
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "analytics-retry", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: () =>
          Promise.reject(new Error("analytics write failed")),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(storedBridgeCalls, 0);
    assert.equal(result.rebuilt, 0);
    assert.equal(result.missingSource, 1);
    assert.equal(result.missingSourceRollupsRecomputed, 0);
  });

  test("FEA-3597: a SWALLOWED per-chunk failure also withholds the stamp", async () => {
    let storedBridgeCalls = 0;
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "chunk-failed", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: 0,
            failed: ids.length,
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(
      storedBridgeCalls,
      0,
      "the stamping bridge must NOT run when the repair reported failure"
    );
    assert.equal(result.missingSourceRollupsRecomputed, 0);
  });

  test("ISS-5071: a metrics-only failure still reports the committed analytics recompute (invalidation) while withholding the stamp", async () => {
    let storedBridgeCalls = 0;
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "metrics-only-failed", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length,
            failed: ids.length,
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(
      result.missingSourceRollupsRecomputed,
      1,
      "the committed analytics recompute must be reported so the caller invalidates its caches — `attempted - failed` would report 0 here"
    );
    assert.equal(
      storedBridgeCalls,
      0,
      "the stamp is the OTHER axis and stays withheld while the repair is incomplete"
    );
  });

  test("FEA-3597: an ABSENT recompute bridge is failure, not vacuous success", async () => {
    let storedBridgeCalls = 0;
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "no-bridge", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(
      storedBridgeCalls,
      0,
      "no bridge means no repair, so the stamp must be withheld"
    );
    assert.equal(result.missingSourceRollupsRecomputed, 0);
  });

  test("ISS-6165: a PARTIAL repair stamps the sessions that repaired and withholds only the ones that did not", async () => {
    const stamped: string[] = [];
    const result = await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "repaired-a", harness: "claude", status: "inactive" },
          { id: "poisoned", harness: "claude", status: "inactive" },
          { id: "repaired-b", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: (sessionId) => {
          stamped.push(sessionId);
          return Promise.resolve({
            rebuilt: true,
            activeRace: false,
            needsResync: false,
          });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 1,
            failed: 1,
            failedSessionIds: ["poisoned"],
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.deepEqual(
      stamped.sort(),
      ["repaired-a", "repaired-b"],
      "the sessions that fully repaired must be stamped so the next pass stops re-selecting them — withholding the whole cohort is what made the rebuild non-convergent"
    );
    assert.ok(
      !stamped.includes("poisoned"),
      "the session the bridge named as unrepaired must stay stale and retryable"
    );
    assert.equal(result.rebuilt, 2);
    assert.equal(result.missingSource, 3);
  });

  test("ISS-6165: a failure set SHORTER than the reported failure count withholds the whole cohort", async () => {
    let storedBridgeCalls = 0;
    await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "short-a", harness: "claude", status: "inactive" },
          { id: "short-b", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 1,
            failed: 1,
            failedSessionIds: [],
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(
      storedBridgeCalls,
      0,
      "a failure set that does not account for every reported failure must withhold the whole cohort, never stamp it"
    );
  });

  test("ISS-6165: a failure set the bridge does NOT name still withholds the whole cohort", async () => {
    let storedBridgeCalls = 0;
    await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "unknown-a", harness: "claude", status: "inactive" },
          { id: "unknown-b", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 1,
            failed: 1,
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(
      storedBridgeCalls,
      0,
      "with no named failure set the gate must stay conservative and withhold every session"
    );
  });

  test("ISS-6165 (@whitlockk): a failure set naming a FOREIGN session withholds the whole cohort", async () => {
    const stamped: string[] = [];
    await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "foreign-a", harness: "claude", status: "inactive" },
          { id: "foreign-b", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: (sessionId) => {
          stamped.push(sessionId);
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 1,
            failed: 1,
            failedSessionIds: ["a-session-we-never-asked-about"],
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.deepEqual(
      stamped,
      [],
      "a named set carrying an id outside the cohort cannot identify the failures, so it must withhold every session rather than stamp the real failure as repaired"
    );
  });

  test("ISS-6165 (@whitlockk): a failure set padded with a DUPLICATE withholds the whole cohort", async () => {
    const stamped: string[] = [];
    await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "dupe-a", harness: "claude", status: "inactive" },
          { id: "dupe-b", harness: "claude", status: "inactive" },
          { id: "dupe-c", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: (sessionId) => {
          stamped.push(sessionId);
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 2,
            failed: 2,
            failedSessionIds: ["dupe-a", "dupe-a"],
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.deepEqual(
      stamped,
      [],
      "a named set whose unique membership is smaller than the failure count leaves a genuine failure unaccounted for, so the gate must withhold the whole cohort"
    );
  });

  test("ISS-6165: a consistent named subset is still honoured after the membership checks", async () => {
    const stamped: string[] = [];
    await runDataRevisionRebuild({
      collectors: [fakeCollector("claude", { sources: [] })],
      db: {
        listStaleRevisionSessions: async () => [
          { id: "ok-a", harness: "claude", status: "inactive" },
          { id: "ok-b", harness: "claude", status: "inactive" },
          { id: "really-failed", harness: "claude", status: "inactive" },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("missing source must not use parser rebuild");
        },
        rebuildComponentInvocationsFromStoredRows: (sessionId) => {
          stamped.push(sessionId);
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids) =>
          Promise.resolve({
            attempted: ids.length,
            committed: ids.length - 1,
            failed: 1,
            failedSessionIds: ["really-failed"],
          }),
      },
      useStoredComponentInvocationRebuild: true,
    });

    assert.deepEqual(
      stamped.sort(),
      ["ok-a", "ok-b"],
      "a unique, in-cohort set matching the failure count must still retire the sessions that repaired"
    );
  });
});
