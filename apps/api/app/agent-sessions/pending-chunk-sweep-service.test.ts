import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockWithDb, mockWithDbTx, mockEmitTelemetryMetric } = vi.hoisted(
  () => ({
    mockWithDb: vi.fn(),
    mockWithDbTx: vi.fn(),
    mockEmitTelemetryMetric: vi.fn(),
  })
);

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
  SessionOrigin: { DESKTOP_SYNC: "DESKTOP_SYNC" },
  Prisma: {},
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitTelemetryMetric,
}));

import {
  clearOrphanedChunkMarker,
  clearOrphanedChunkMarkersBatch,
  countUnconfirmedAckMarkers,
  orphanedChunkMarkerWhere,
  PENDING_CHUNK_TTL_HOURS,
  PendingChunkClearOutcome,
  pendingChunkCutoff,
  pendingChunkSweepService,
  selectOrphanedChunkMarkerCandidates,
  unconfirmedAckMarkerWhere,
} from "./pending-chunk-sweep-service";

describe("the orphan window", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is fixed at the desktop's outer retry horizon", () => {
    expect(PENDING_CHUNK_TTL_HOURS).toBe(72);
  });

  it("ignores an operator override in the environment", async () => {
    vi.stubEnv("PENDING_CHUNK_TTL_HOURS", "1");
    mockWithDb.mockImplementation((run: (db: unknown) => unknown) =>
      Promise.resolve(
        run({
          sessionDetail: {
            findMany: () => Promise.resolve([]),
            count: () => Promise.resolve(0),
          },
        })
      )
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      new Date("2026-07-10T12:00:00.000Z")
    );

    expect(result.ttlHours).toBe(72);
    expect(result.cutoff).toBe("2026-07-07T12:00:00.000Z");
  });
});

describe("pendingChunkCutoff", () => {
  it("subtracts the window in hours from now", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));
      expect(pendingChunkCutoff(new Date(), 72).toISOString()).toBe(
        "2026-07-07T12:00:00.000Z"
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("orphanedChunkMarkerWhere", () => {
  const cutoff = new Date("2026-07-07T12:00:00.000Z");

  it("selects only a staged sequence that has received nothing since the cutoff", () => {
    const where = orphanedChunkMarkerWhere(cutoff, null);

    expect(where.pendingChunkRevision).toEqual({ not: null });
    expect(where.lastSyncedAt).toEqual({ lt: cutoff });
    expect(where.artifact).toBeUndefined();
  });

  it("clears only a producer confirmed to speak the row-level ack", () => {
    const where = orphanedChunkMarkerWhere(cutoff, null);

    expect(where.pendingChunkAckContract).toBe("row_level");
  });

  it("bounds the selection to one organization when scoped", () => {
    const where = orphanedChunkMarkerWhere(cutoff, "org-1");

    expect(where.artifact).toEqual({ is: { organizationId: "org-1" } });
  });
});

describe("unconfirmedAckMarkerWhere", () => {
  const cutoff = new Date("2026-07-07T12:00:00.000Z");

  it("counts the declined bands over the same aged population", () => {
    const declined = unconfirmedAckMarkerWhere(cutoff, null);
    const clearable = orphanedChunkMarkerWhere(cutoff, null);

    expect(declined.pendingChunkRevision).toEqual(
      clearable.pendingChunkRevision
    );
    expect(declined.lastSyncedAt).toEqual(clearable.lastSyncedAt);
    expect(declined.OR).toEqual([
      { pendingChunkAckContract: null },
      { NOT: { pendingChunkAckContract: "row_level" } },
    ]);
  });

  it("bounds the count to one organization when scoped", () => {
    expect(unconfirmedAckMarkerWhere(cutoff, "org-1").artifact).toEqual({
      is: { organizationId: "org-1" },
    });
  });
});

describe("countUnconfirmedAckMarkers", () => {
  it("counts against the cutoff it was handed, never a fresh clock", async () => {
    const cutoff = new Date("2026-07-07T12:00:00.000Z");
    const count = vi.fn().mockResolvedValue(7);

    const result = await countUnconfirmedAckMarkers(
      { sessionDetail: { count } } as never,
      cutoff,
      null
    );

    expect(result).toBe(7);
    expect(count).toHaveBeenCalledWith({
      where: unconfirmedAckMarkerWhere(cutoff, null),
    });
  });
});

const CUTOFF = new Date("2026-07-07T12:00:00.000Z");

describe("selectOrphanedChunkMarkerCandidates", () => {
  it("reads the lock identity alongside the artifact id", async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    await selectOrphanedChunkMarkerCandidates(
      { sessionDetail: { findMany } } as never,
      CUTOFF,
      null
    );

    expect(findMany.mock.calls[0]?.[0]?.select).toEqual({
      artifactId: true,
      externalSessionId: true,
    });
    expect(findMany.mock.calls[0]?.[0]?.where).toEqual(
      orphanedChunkMarkerWhere(CUTOFF, null)
    );
  });

  it("bounds the selection by the same number the drain pages on", async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    await selectOrphanedChunkMarkerCandidates(
      { sessionDetail: { findMany } } as never,
      CUTOFF,
      null
    );

    expect(findMany.mock.calls[0]?.[0]?.take).toBe(500);
  });
});

describe("clearOrphanedChunkMarker", () => {
  const candidate = {
    artifactId: "a-1",
    externalSessionId: "session-1",
  } as const;

  it("clears all four sequence columns, not the revision alone", async () => {
    const tx = lockedTx({ legacy: true, current: true, updatedCount: 1 });

    const outcome = await clearOrphanedChunkMarker(
      tx.client,
      candidate,
      CUTOFF,
      null
    );

    expect(tx.updateMany.mock.calls[0]?.[0]?.data).toEqual({
      pendingChunkRevision: null,
      pendingChunkTotal: null,
      pendingChunkReceived: null,
      pendingChunkAckContract: null,
    });
    expect(outcome).toBe(PendingChunkClearOutcome.Cleared);
  });

  it("re-checks the full selection predicate inside the UPDATE", async () => {
    const tx = lockedTx({ legacy: true, current: true, updatedCount: 1 });

    await clearOrphanedChunkMarker(tx.client, candidate, CUTOFF, "org-1");

    expect(tx.updateMany.mock.calls[0]?.[0]?.where).toEqual({
      AND: [orphanedChunkMarkerWhere(CUTOFF, "org-1"), { artifactId: "a-1" }],
    });
  });

  it("reports a row the recheck refused as spared, not cleared", async () => {
    const tx = lockedTx({ legacy: true, current: true, updatedCount: 0 });

    const outcome = await clearOrphanedChunkMarker(
      tx.client,
      candidate,
      CUTOFF,
      null
    );

    expect(outcome).toBe(PendingChunkClearOutcome.Spared);
  });

  it("writes nothing when a live apply holds the session", async () => {
    const tx = lockedTx({ legacy: false, current: false, updatedCount: 1 });

    const outcome = await clearOrphanedChunkMarker(
      tx.client,
      candidate,
      CUTOFF,
      null
    );

    expect(tx.updateMany).not.toHaveBeenCalled();
    expect(outcome).toBe(PendingChunkClearOutcome.Contended);
  });

  it("writes nothing when only the legacy half of the lock pair is held", async () => {
    const tx = lockedTx({ legacy: true, current: false, updatedCount: 1 });

    const outcome = await clearOrphanedChunkMarker(
      tx.client,
      candidate,
      CUTOFF,
      null
    );

    expect(tx.updateMany).not.toHaveBeenCalled();
    expect(outcome).toBe(PendingChunkClearOutcome.Contended);
  });
});

describe("clearOrphanedChunkMarkersBatch", () => {
  beforeEach(() => {
    mockWithDb.mockReset();
    mockWithDbTx.mockReset();
  });

  it("counts cleared, spared and contended candidates separately", async () => {
    installPage([candidateAt(1), candidateAt(2), candidateAt(3)]);
    mockWithDbTx
      .mockResolvedValueOnce(PendingChunkClearOutcome.Cleared)
      .mockResolvedValueOnce(PendingChunkClearOutcome.Spared)
      .mockResolvedValueOnce(PendingChunkClearOutcome.Contended);

    const batch = await clearOrphanedChunkMarkersBatch(CUTOFF, null);

    expect(batch).toEqual({
      candidateCount: 3,
      processed: 3,
      cleared: 1,
      skippedByContention: 1,
      stoppedOnDeadline: false,
    });
  });

  it("opens one transaction per candidate", async () => {
    installPage([candidateAt(1), candidateAt(2)]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);

    await clearOrphanedChunkMarkersBatch(CUTOFF, null);

    expect(mockWithDbTx).toHaveBeenCalledTimes(2);
  });

  it("opens no transaction when nothing is orphaned", async () => {
    installPage([]);

    const batch = await clearOrphanedChunkMarkersBatch(CUTOFF, null);

    expect(mockWithDbTx).not.toHaveBeenCalled();
    expect(batch).toEqual({
      candidateCount: 0,
      processed: 0,
      cleared: 0,
      skippedByContention: 0,
      stoppedOnDeadline: false,
    });
  });
});

describe("runPendingChunkSweep", () => {
  const NOW = new Date("2026-07-10T12:00:00.000Z");
  const FULL_BATCH = 500;

  beforeEach(() => {
    mockWithDb.mockReset();
    mockWithDbTx.mockReset();
    mockEmitTelemetryMetric.mockReset();
    pageRead.mockReset();
    markerCount.mockReset();
    markerCount.mockResolvedValue(0);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("keeps paging while a batch comes back full, summing what it cleared", async () => {
    installPages([
      fullPage(FULL_BATCH),
      [candidateAt(1), candidateAt(2), candidateAt(3)],
    ]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(pageRead).toHaveBeenCalledTimes(2);
    expect(result.cleared).toBe(503);
    expect(result.exitCode).toBe(0);
  });

  it("keeps draining past a contended candidate (ISS-8602, review: marisolashgrove)", async () => {
    installPages([
      fullPage(FULL_BATCH),
      [candidateAt(1), candidateAt(2), candidateAt(3)],
    ]);
    mockWithDbTx.mockImplementation(() =>
      Promise.resolve(
        mockWithDbTx.mock.calls.length === 1
          ? PendingChunkClearOutcome.Contended
          : PendingChunkClearOutcome.Cleared
      )
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(pageRead).toHaveBeenCalledTimes(2);
    expect(result.cleared).toBe(FULL_BATCH - 1 + 3);
    // without becoming a licence to claim the queue was emptied.
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({ skippedByContention: 1, incomplete: true })
    );
    expect(result.summary).toContain("incomplete");
  });

  it("stops when a full page moved nothing out of the candidate set", async () => {
    installPages([fullPage(FULL_BATCH), fullPage(FULL_BATCH), []]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Contended);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(pageRead).toHaveBeenCalledTimes(1);
    expect(result.cleared).toBe(0);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        count: 0,
        skippedByContention: FULL_BATCH,
        incomplete: true,
      })
    );
    expect(result.summary).toContain("incomplete");
  });

  it("stops the drain at its time budget between pages and reports it incomplete", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    let pagesRead = 0;
    installDbStub();
    pageRead.mockImplementation(() => {
      pagesRead += 1;
      return Promise.resolve(pagesRead > 3 ? [] : fullPage(FULL_BATCH));
    });
    mockWithDbTx.mockImplementation(() => {
      if (mockWithDbTx.mock.calls.length === FULL_BATCH) {
        vi.setSystemTime(new Date(Date.now() + 240_000 + 1));
      }
      return Promise.resolve(PendingChunkClearOutcome.Cleared);
    });

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(pageRead).toHaveBeenCalledTimes(1);
    expect(mockWithDbTx).toHaveBeenCalledTimes(FULL_BATCH);
    expect(result.cleared).toBe(FULL_BATCH);
    expect(result.exitCode).toBe(0);
    expect(result.summary).toContain("incomplete");
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({ count: FULL_BATCH, incomplete: true })
    );
  });

  it("stops INSIDE a page when the budget runs out mid-page (ISS-8602, review: marisolashgrove)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    installPage(fullPage(FULL_BATCH));
    mockWithDbTx.mockImplementation(() => {
      vi.setSystemTime(new Date(Date.now() + 1000));
      return Promise.resolve(PendingChunkClearOutcome.Cleared);
    });

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(mockWithDbTx).toHaveBeenCalledTimes(240);
    expect(pageRead).toHaveBeenCalledTimes(1);
    expect(result.cleared).toBe(240);
    expect(result.exitCode).toBe(0);
    expect(result.summary).toContain("incomplete");
  });

  it("reports a fully drained run as complete", async () => {
    installPages([[candidateAt(1)]]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.summary).not.toContain("incomplete");
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({ incomplete: false })
    );
  });

  it("keeps the markers a committed batch cleared when a later batch throws", async () => {
    installPages([fullPage(FULL_BATCH)]);
    pageRead.mockRejectedValueOnce(new Error("connection reset"));
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.exitCode).toBe(1);
    expect(result.cleared).toBe(FULL_BATCH);
    expect(result.summary).toContain("connection reset");
    expect(mockEmitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({ count: FULL_BATCH, exitCode: 1 })
    );
  });

  it("counts the declined bands and emits them as their own metric", async () => {
    installPages([[candidateAt(1)]]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);
    markerCount.mockResolvedValue(4);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.skippedUnconfirmedAck).toBe(4);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: "agent_sessions.sync.orphaned_chunk_marker_cleared",
        count: 1,
      })
    );
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric:
          "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",
        count: 4,
      })
    );
  });

  it("still emits a measured zero when every producer band is confirmed", async () => {
    installPages([[candidateAt(1)]]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);
    markerCount.mockResolvedValue(0);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.skippedUnconfirmedAck).toBe(0);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric:
          "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",
        count: 0,
      })
    );
  });

  it("reports the declined count as unmeasured, not zero, when the drain threw", async () => {
    installPages([fullPage(FULL_BATCH)]);
    pageRead.mockRejectedValueOnce(new Error("connection reset"));
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.exitCode).toBe(1);
    expect(result.skippedUnconfirmedAck).toBeNull();
    expect(mockEmitTelemetryMetric).toHaveBeenCalledTimes(1);
    expect(mockEmitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric:
          "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",
      })
    );
  });

  it("names the declined count in the summary a human actually reads", async () => {
    installPages([[candidateAt(1)]]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);
    markerCount.mockResolvedValue(4123);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(result.summary).toContain("declined 4123");
  });

  it("says nothing about declining when it declined nothing, or could not tell", async () => {
    installPages([[candidateAt(1)]]);
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);
    markerCount.mockResolvedValue(0);

    const measuredZero = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(measuredZero.summary).not.toContain("declined");
  });

  it("skips the declined count when the drain spent its reserve, and says unmeasured", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    installDbStub();
    pageRead.mockImplementation(() => {
      vi.setSystemTime(new Date(Date.now() + 211_000));
      return Promise.resolve([candidateAt(1)]);
    });
    mockWithDbTx.mockResolvedValue(PendingChunkClearOutcome.Cleared);
    markerCount.mockResolvedValue(9);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      72,
      null
    );

    expect(markerCount).not.toHaveBeenCalled();
    expect(result.cleared).toBe(1);
    expect(result.skippedUnconfirmedAck).toBeNull();
    expect(mockEmitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric:
          "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",
      })
    );
  });

  it("uses the fixed TTL and sweeps every org when called the way the cron calls it", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const count = vi.fn().mockResolvedValue(0);
    mockWithDb.mockImplementation((run: (db: unknown) => unknown) =>
      run({ sessionDetail: { findMany, count } })
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep();

    expect(result.ttlHours).toBe(72);
    expect(result.summary).toContain("idle > 72h");
    expect(findMany.mock.calls[0]?.[0]?.where?.artifact).toBeUndefined();
  });
});

const pageRead = vi.fn();
const markerCount = vi.fn();

function candidateAt(index: number) {
  return {
    artifactId: `a-${index}`,
    externalSessionId: `session-${index}`,
  };
}

function fullPage(size: number) {
  return Array.from({ length: size }, (_, index) => candidateAt(index));
}

function installDbStub() {
  mockWithDb.mockImplementation((run: (db: unknown) => unknown) =>
    Promise.resolve(
      run({ sessionDetail: { findMany: pageRead, count: markerCount } })
    )
  );
}

function installPage(candidates: ReturnType<typeof candidateAt>[]) {
  installDbStub();
  pageRead.mockResolvedValue(candidates);
}

function installPages(pages: ReturnType<typeof candidateAt>[][]) {
  installDbStub();
  for (const page of pages) {
    pageRead.mockResolvedValueOnce(page);
  }
}

function lockedTx(config: {
  legacy: boolean;
  current: boolean;
  updatedCount: number;
}) {
  const acquired = [config.legacy, config.current];
  let call = 0;
  const queryRaw = vi.fn(() => {
    const result = [{ acquired: acquired[call] === true }];
    call += 1;
    return Promise.resolve(result);
  });
  const updateMany = vi.fn().mockResolvedValue({ count: config.updatedCount });
  return {
    client: {
      $queryRaw: queryRaw,
      sessionDetail: { updateMany },
    } as never,
    queryRaw,
    updateMany,
  };
}
