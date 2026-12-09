import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import type { DataRevisionRebuildProgress } from "../src/main/collectors/engine/data-revision-rebuild-progress.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

type StaleRow = { id: string; harness: string; status: string };

function staleRows(count: number, status = "inactive"): StaleRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `iss-6241-${index}`,
    harness: "claude",
    status,
  }));
}

async function collectProgress(stale: StaleRow[]): Promise<{
  reports: DataRevisionRebuildProgress[];
  rebuilt: number;
}> {
  const reports: DataRevisionRebuildProgress[] = [];
  const collector = fakeCollector("claude", {
    sources: stale.map((row) => `/fake/${row.id}.jsonl`),
    sessionIdForSource: (source: string) =>
      String(source).replace("/fake/", "").replace(".jsonl", ""),
  });
  const result = await runDataRevisionRebuild({
    collectors: [collector],
    db: {
      listStaleRevisionSessions: async () => stale,
      rebuildSessionFromParse: () =>
        Promise.resolve({ rebuilt: true, activeRace: false }),
      deleteSessionRow: () => Promise.resolve(true),
    },
    parseSource: (_collector: unknown, source: unknown) =>
      Promise.resolve([
        makeSession({
          sessionId: String(source).replace("/fake/", "").replace(".jsonl", ""),
        }),
      ]),
    reportProgress: (progress) => {
      reports.push({ ...progress });
    },
  });
  return { reports, rebuilt: result.rebuilt };
}

describe("ISS-6241 data-revision rebuild progress", () => {
  test("reports a REAL denominator: the seeded terminal-stale population", async () => {
    const { reports, rebuilt } = await collectProgress(staleRows(4));

    assert.equal(rebuilt, 4);
    assert.ok(reports.length > 0, "the pass must report progress");
    assert.deepEqual(
      [...new Set(reports.map((r) => r.total))],
      [4],
      "total must be the seeded population and must not drift"
    );
    assert.deepEqual(reports.at(0), { processed: 0, total: 4 });
    assert.deepEqual(reports.at(-1), { processed: 4, total: 4 });
  });

  test("the numerator only ever advances, and never passes its own total", async () => {
    const { reports } = await collectProgress(staleRows(5));

    let previous = -1;
    for (const report of reports) {
      assert.ok(
        report.processed > previous,
        `processed must strictly advance (saw ${report.processed} after ${previous})`
      );
      assert.ok(
        report.processed <= report.total,
        `processed ${report.processed} must never exceed total ${report.total}`
      );
      previous = report.processed;
    }
  });

  test("counts only sessions the pass will WORK, excluding the active ones it skips", async () => {
    const { reports } = await collectProgress([
      ...staleRows(3),
      { id: "iss-6241-active-a", harness: "claude", status: "active" },
      { id: "iss-6241-active-b", harness: "claude", status: "active" },
    ]);

    assert.deepEqual(
      [...new Set(reports.map((r) => r.total))],
      [3],
      "the two active rows are skipped, so the population is 3, not 5"
    );
    assert.deepEqual(reports.at(-1), { processed: 3, total: 3 });
  });

  test("does not reach N of N while the repair tail still has work (ISS-6241)", async () => {
    const stale = staleRows(3);
    const reports: DataRevisionRebuildProgress[] = [];
    const seenDuringRepair: DataRevisionRebuildProgress[] = [];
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
        recomputeAnalyticsRollups: (ids: string[]) => {
          seenDuringRepair.push(...reports);
          return Promise.resolve({
            recomputed: ids.length,
            sessionIds: ids,
          } as never);
        },
      },
      reportProgress: (progress) => {
        reports.push({ ...progress });
      },
    });

    assert.ok(
      seenDuringRepair.length > 0,
      "the repair tail must have observed at least one report"
    );
    assert.ok(
      seenDuringRepair.every((r) => r.processed < r.total),
      `no report may read as complete during the repair tail (saw ${JSON.stringify(seenDuringRepair)})`
    );
    assert.deepEqual(reports.at(-1), { processed: 3, total: 3 });
  });

  test("reports NOTHING when there is no population to substantiate a total", async () => {
    const { reports } = await collectProgress([]);

    assert.deepEqual(reports, []);
  });

  test("reports nothing when every stale row is skipped as active", async () => {
    const { reports } = await collectProgress(staleRows(3, "active"));

    assert.deepEqual(reports, []);
  });

  test("stays silent when no consumer asked for progress", async () => {
    const stale = staleRows(2);
    const collector = fakeCollector("claude", {
      sources: stale.map((row) => `/fake/${row.id}.jsonl`),
      sessionIdForSource: (source: string) =>
        String(source).replace("/fake/", "").replace(".jsonl", ""),
    });
    const result = await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => stale,
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: (_collector: unknown, source: unknown) =>
        Promise.resolve([
          makeSession({
            sessionId: String(source)
              .replace("/fake/", "")
              .replace(".jsonl", ""),
          }),
        ]),
    });

    assert.equal(result.rebuilt, 2);
    assert.equal(result.staleTotal, 2);
  });
});
