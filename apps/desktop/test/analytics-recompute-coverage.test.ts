import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { recomputeAnalyticsRollupsFor } from "../src/main/database/analytics-recompute.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

type WriteOutcome = "ok" | "fail";

function createScriptedPrisma(
  outcomes: WriteOutcome[],
  failureMessage: (callIndex: number) => string = (i) => `boom-${i}`
): {
  prisma: DesktopPrisma;
  writeCallCount: () => number;
} {
  let callIndex = 0;
  const prisma = {
    client: {
      $queryRawUnsafe: () => Promise.resolve([]),
    },
    write: () => {
      const idx = callIndex;
      callIndex += 1;
      const outcome = outcomes[idx] ?? "ok";
      return outcome === "ok"
        ? Promise.resolve(undefined)
        : Promise.reject(new Error(failureMessage(idx)));
    },
    read: () => {
      throw new Error("unexpected read() call");
    },
    disconnect: () => {
      throw new Error("unexpected disconnect() call");
    },
    readWalProbeHealth: () => {
      throw new Error("unexpected readWalProbeHealth() call");
    },
    readStorageExhaustionHealth: () => {
      throw new Error("unexpected readStorageExhaustionHealth() call");
    },
  } as unknown as DesktopPrisma;
  return { prisma, writeCallCount: () => callIndex };
}

function untouchablePrisma(): DesktopPrisma {
  const fail = (name: string) => (): never => {
    throw new Error(`unexpected ${name}() call`);
  };
  return {
    client: { $queryRawUnsafe: fail("client.$queryRawUnsafe") },
    write: fail("write"),
    read: fail("read"),
    disconnect: fail("disconnect"),
    readWalProbeHealth: fail("readWalProbeHealth"),
    readStorageExhaustionHealth: fail("readStorageExhaustionHealth"),
  } as unknown as DesktopPrisma;
}

const NOW_ISO = "2026-01-01T00:00:00.000Z";

const PRIMARY_FAILURE_LOG_RE =
  /recomputeAnalyticsRollups failed for chunk \[0, 3\): boom/;
const METRICS_FAILURE_LOG_RE =
  /recomputeAnalyticsRollups metrics refresh failed for 2 session\(s\): metrics-boom/;
const SECOND_CHUNK_FAILURE_LOG_RE =
  /recomputeAnalyticsRollups failed for chunk \[25, 30\): chunk2-boom/;

describe("recomputeAnalyticsRollupsFor", () => {
  test("returns the zero-result shape and never touches prisma when sessionIds is empty", async () => {
    const prisma = untouchablePrisma();
    const log: string[] = [];
    const result = await recomputeAnalyticsRollupsFor(
      prisma,
      [],
      () => NOW_ISO,
      (m) => log.push(m)
    );
    assert.deepEqual(result, {
      attempted: 0,
      committed: 0,
      failed: 0,
      failedSessionIds: [],
    });
    assert.deepEqual(log, []);
  });

  test("reports committed with zero failures when both the analytics and metrics writes succeed", async () => {
    const { prisma, writeCallCount } = createScriptedPrisma(["ok", "ok"]);
    const log: string[] = [];
    const result = await recomputeAnalyticsRollupsFor(
      prisma,
      ["a", "b", "c"],
      () => NOW_ISO,
      (m) => log.push(m)
    );
    assert.deepEqual(result, {
      attempted: 3,
      committed: 3,
      failed: 0,
      failedSessionIds: [],
    });
    assert.equal(writeCallCount(), 2, "one primary write + one metrics write");
    assert.deepEqual(log, []);
  });

  test("counts a failed primary rollup transaction, skips the metrics write, and logs the chunk range", async () => {
    const { prisma, writeCallCount } = createScriptedPrisma(
      ["fail"],
      () => "boom"
    );
    const log: string[] = [];
    const result = await recomputeAnalyticsRollupsFor(
      prisma,
      ["a", "b", "c"],
      () => NOW_ISO,
      (m) => log.push(m)
    );
    assert.deepEqual(result, {
      attempted: 3,
      committed: 0,
      failed: 3,
      failedSessionIds: ["a", "b", "c"],
    });
    assert.equal(
      writeCallCount(),
      1,
      "the metrics write must never run once the primary write throws"
    );
    assert.equal(log.length, 1);
    assert.match(log[0], PRIMARY_FAILURE_LOG_RE);
  });

  test("counts a metrics-only failure as failed while still reporting the analytics write committed", async () => {
    const { prisma, writeCallCount } = createScriptedPrisma(
      ["ok", "fail"],
      () => "metrics-boom"
    );
    const log: string[] = [];
    const result = await recomputeAnalyticsRollupsFor(
      prisma,
      ["a", "b"],
      () => NOW_ISO,
      (m) => log.push(m)
    );
    assert.deepEqual(result, {
      attempted: 2,
      committed: 2,
      failed: 2,
      failedSessionIds: ["a", "b"],
    });
    assert.ok(result.committed + result.failed > result.attempted);
    assert.equal(writeCallCount(), 2);
    assert.equal(log.length, 1);
    assert.match(log[0], METRICS_FAILURE_LOG_RE);
  });

  test("continues past a failed chunk and still repairs the remaining ones", async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `sess-${i}`);
    const { prisma, writeCallCount } = createScriptedPrisma(
      ["ok", "ok", "fail"],
      () => "chunk2-boom"
    );
    const log: string[] = [];
    const result = await recomputeAnalyticsRollupsFor(
      prisma,
      ids,
      () => NOW_ISO,
      (m) => log.push(m)
    );
    assert.equal(result.attempted, 30);
    assert.equal(result.committed, 25, "chunk1 fully repaired");
    assert.equal(result.failed, 5, "only chunk2 is unrepaired");
    assert.deepEqual(result.failedSessionIds, ids.slice(25));
    assert.equal(
      writeCallCount(),
      3,
      "chunk1 primary+metrics, then chunk2 primary; chunk2 metrics never attempted"
    );
    assert.equal(log.length, 1);
    assert.match(log[0], SECOND_CHUNK_FAILURE_LOG_RE);
  });
});
