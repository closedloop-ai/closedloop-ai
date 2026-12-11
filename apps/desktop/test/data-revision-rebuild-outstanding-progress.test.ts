import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import type { DataRevisionRebuildProgress } from "../src/main/collectors/engine/data-revision-rebuild-progress.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

type StaleRow = { id: string; harness: string; status: string };

function staleRows(count: number, prefix = "iss-6241-out"): StaleRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    harness: "claude",
    status: "inactive",
  }));
}

function sessionIdFromSource(source: unknown): string {
  return String(source).replace("/fake/", "").replace(".jsonl", "");
}

describe("ISS-6241 outstanding retry work is never counted as processed", () => {
  test("a mapped Retry parse failure does not reach N of N", async () => {
    const stale = staleRows(3);
    const reports: DataRevisionRebuildProgress[] = [];
    const collector = fakeCollector("claude", {
      sources: stale.map((row) => `/fake/${row.id}.jsonl`),
      sessionIdForSource: (source: string) => sessionIdFromSource(source),
    });

    await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => stale,
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: (_collector: unknown, source: unknown) => {
        if (sessionIdFromSource(source) === stale[0].id) {
          return Promise.reject(new Error("transient read failure"));
        }
        return Promise.resolve([
          makeSession({ sessionId: sessionIdFromSource(source) }),
        ]);
      },
      reportProgress: (progress) => {
        reports.push({ ...progress });
      },
    });

    assert.deepEqual(
      reports.at(-1),
      { processed: 2, total: 3 },
      "the retryable session must stay outstanding, not be counted as done"
    );
  });

  test("an unmapped source that may still own its ids does not reach N of N", async () => {
    const stale = staleRows(3);
    const reports: DataRevisionRebuildProgress[] = [];
    const collector = fakeCollector("claude", {
      batch: true,
      sources: ["/fake/opencode.db"],
      listSourcesForRebuild: () => ["/fake/opencode.db"],
    });

    await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => stale,
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: () => Promise.resolve([]),
      reportProgress: (progress) => {
        reports.push({ ...progress });
      },
    });

    assert.ok(
      reports.every((report) => report.processed < report.total),
      `no report may claim completion while every id is still retryable (saw ${JSON.stringify(reports)})`
    );
  });

  test("a partial repair leaves the withheld sessions outstanding", async () => {
    const stale = staleRows(4);
    const reports: DataRevisionRebuildProgress[] = [];
    const collector = fakeCollector("claude", {
      sources: [],
      sessionIdForSource: () => null,
    });

    await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => stale,
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
        recomputeAnalyticsRollups: (ids: string[]) =>
          Promise.resolve({
            recomputed: ids.length - 1,
            failed: 1,
            attempted: ids.length,
            committed: ids.length - 1,
            sessionIds: ids.slice(1),
            failedSessionIds: [ids[0]],
          } as never),
      },
      reportProgress: (progress) => {
        reports.push({ ...progress });
      },
    });

    assert.deepEqual(
      reports.at(-1),
      { processed: 3, total: 4 },
      "the session the repair withheld must not be counted as repaired"
    );
  });
});

describe("ISS-6241 the batch path reports live, not 0-then-N", () => {
  test("emits per-session progress inside a single-source batch drain", async () => {
    const stale = staleRows(5, "iss-6241-batch");
    const reports: DataRevisionRebuildProgress[] = [];
    const collector = fakeCollector("claude", {
      batch: true,
      sources: ["/fake/opencode.db"],
      listSourcesForRebuild: () => ["/fake/opencode.db"],
    });

    await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => stale,
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: () =>
        Promise.resolve(stale.map((row) => makeSession({ sessionId: row.id }))),
      reportProgress: (progress) => {
        reports.push({ ...progress });
      },
    });

    const numerators = [...new Set(reports.map((report) => report.processed))];
    assert.deepEqual(
      numerators,
      [0, 1, 2, 3, 4, 5],
      "every per-session transition inside the batch must be reported"
    );
  });
});
