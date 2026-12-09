import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockEmitTelemetryMetric } = vi.hoisted(() => ({
  mockEmitTelemetryMetric: vi.fn(),
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mockEmitTelemetryMetric,
}));

import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import {
  clearOrphanedChunkMarker,
  pendingChunkSweepService,
  selectOrphanedChunkMarkerCandidates,
} from "./pending-chunk-sweep-service";
import { acquireSessionAdvisoryLocks } from "./service/advisory-locks";
import {
  type ChunkGatingInput,
  resolveChunkGating,
} from "./service/chunk-revision-gating";
import { SessionSyncMetric } from "./service/session-sync-metrics";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const NOW = new Date("2026-07-10T12:00:00.000Z");
const TTL_HOURS = 72;
const TTL_MS = 259_200_000;
const EPSILON_MS = 60_000;
const JUST_INSIDE_TTL = new Date(NOW.getTime() - TTL_MS + EPSILON_MS);
const JUST_OUTSIDE_TTL = new Date(NOW.getTime() - TTL_MS - EPSILON_MS);

const ROW_LEVEL_BAND = "row_level";
const WHOLE_BATCH_BAND = "whole_batch";

const STAGED_MARKER = {
  pendingChunkRevision: 42,
  pendingChunkTotal: 3,
  pendingChunkReceived: 1,
  pendingChunkAckContract: ROW_LEVEL_BAND,
} as const;

const CLEARED_MARKER = {
  pendingChunkRevision: null,
  pendingChunkTotal: null,
  pendingChunkReceived: null,
  pendingChunkAckContract: null,
} as const;

describeIfDb("pendingChunkSweepService.runPendingChunkSweep", () => {
  const tracker = createCommittedTestOrganizationTracker();

  beforeEach(() => {
    mockEmitTelemetryMetric.mockClear();
  });

  afterEach(async () => {
    await tracker.cleanup();
  });

  it("clears the marker past the TTL and leaves the one inside it whole", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const live = await seedStagedSequence(
      organizationId,
      user.id,
      "live",
      JUST_INSIDE_TTL
    );
    const orphan = await seedStagedSequence(
      organizationId,
      user.id,
      "orphan",
      JUST_OUTSIDE_TTL
    );
    const unmarked = await createTestSessionDetail({
      organizationId,
      userId: user.id,
      label: "unmarked",
      lastSyncedAt: JUST_OUTSIDE_TTL,
    });

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(result.cleared).toBe(1);
    expect(result.exitCode).toBe(0);
    expect(await readMarker(orphan)).toEqual(CLEARED_MARKER);
    expect(await readMarker(live)).toEqual(STAGED_MARKER);
    expect(await readMarker(unmarked)).toEqual(CLEARED_MARKER);
  });

  it("clears the confirmed band and leaves the unconfirmed ones standing", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const confirmed = await seedStagedSequence(
      organizationId,
      user.id,
      "confirmed",
      JUST_OUTSIDE_TTL,
      ROW_LEVEL_BAND
    );
    const legacy = await seedStagedSequence(
      organizationId,
      user.id,
      "legacy",
      JUST_OUTSIDE_TTL,
      WHOLE_BATCH_BAND
    );
    const unknown = await seedStagedSequence(
      organizationId,
      user.id,
      "unknown",
      JUST_OUTSIDE_TTL,
      null
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(result.cleared).toBe(1);
    expect(await readMarker(confirmed)).toEqual(CLEARED_MARKER);
    expect(await readMarker(legacy)).toEqual({
      ...STAGED_MARKER,
      pendingChunkAckContract: WHOLE_BATCH_BAND,
    });
    expect(await readMarker(unknown)).toEqual({
      ...STAGED_MARKER,
      pendingChunkAckContract: null,
    });
    expect(result.skippedUnconfirmedAck).toBe(2);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric:
          "agent_sessions.sync.orphaned_chunk_marker_skipped_unconfirmed_ack",
        count: 2,
      })
    );
  });

  it("still applies a legacy client's resumed tail after the TTL, where a cleared one is refused", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const legacy = await seedStagedSequence(
      organizationId,
      user.id,
      "legacy-resume",
      JUST_OUTSIDE_TTL,
      WHOLE_BATCH_BAND
    );
    const confirmed = await seedStagedSequence(
      organizationId,
      user.id,
      "confirmed-resume",
      JUST_OUTSIDE_TTL,
      ROW_LEVEL_BAND
    );

    await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    const legacyDecision = resolveChunkGating(
      await resumedTailGatingInput(legacy)
    );
    const confirmedDecision = resolveChunkGating(
      await resumedTailGatingInput(confirmed)
    );

    expect(legacyDecision.isForeignChunk).toBe(false);
    expect(legacyDecision.pendingChunkPatch).toEqual({
      pendingChunkReceived: 2,
    });

    expect(confirmedDecision.isForeignChunk).toBe(true);
  });

  it("counts only the scoped organization's declined markers", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const otherOrganizationId = await tracker.create();
    const otherUser = await createTestUser(otherOrganizationId);
    await seedStagedSequence(
      organizationId,
      user.id,
      "declined-in-scope",
      JUST_OUTSIDE_TTL,
      WHOLE_BATCH_BAND
    );
    await seedStagedSequence(
      otherOrganizationId,
      otherUser.id,
      "declined-out-of-scope",
      JUST_OUTSIDE_TTL,
      WHOLE_BATCH_BAND
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(result.cleared).toBe(0);
    expect(result.skippedUnconfirmedAck).toBe(1);
  });

  it("emits the repair once per run, carrying the markers it cleared", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    await seedStagedSequence(organizationId, user.id, "live", JUST_INSIDE_TTL);
    await seedStagedSequence(
      organizationId,
      user.id,
      "orphan-a",
      JUST_OUTSIDE_TTL
    );
    await seedStagedSequence(
      organizationId,
      user.id,
      "orphan-b",
      JUST_OUTSIDE_TTL
    );

    await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(
      mockEmitTelemetryMetric.mock.calls.filter(
        ([event]) =>
          event?.metric === SessionSyncMetric.OrphanedChunkMarkerCleared
      )
    ).toHaveLength(1);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.OrphanedChunkMarkerCleared,
        count: 2,
        ttlHours: TTL_HOURS,
      })
    );
  });

  it("still reports a zero repair when every staged sequence is inside the TTL", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    await seedStagedSequence(organizationId, user.id, "live", JUST_INSIDE_TTL);

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(result.cleared).toBe(0);
    expect(mockEmitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.OrphanedChunkMarkerCleared,
        count: 0,
      })
    );
  });

  it("spares a sequence whose last chunk landed exactly at the cutoff", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const atCutoff = await seedStagedSequence(
      organizationId,
      user.id,
      "at-cutoff",
      new Date(NOW.getTime() - TTL_MS)
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      organizationId
    );

    expect(result.cleared).toBe(0);
    expect(await readMarker(atCutoff)).toEqual(STAGED_MARKER);
  });

  it("leaves another organization's orphan untouched when scoped", async () => {
    const sweptOrg = await tracker.create();
    const sparedOrg = await tracker.create();
    const sweptUser = await createTestUser(sweptOrg);
    const sparedUser = await createTestUser(sparedOrg);
    const swept = await seedStagedSequence(
      sweptOrg,
      sweptUser.id,
      "swept",
      JUST_OUTSIDE_TTL
    );
    const sweptOrgLive = await seedStagedSequence(
      sweptOrg,
      sweptUser.id,
      "swept-org-live",
      JUST_INSIDE_TTL
    );
    const spared = await seedStagedSequence(
      sparedOrg,
      sparedUser.id,
      "spared",
      JUST_OUTSIDE_TTL
    );

    const result = await pendingChunkSweepService.runPendingChunkSweep(
      NOW,
      TTL_HOURS,
      sweptOrg
    );

    expect(result.cleared).toBe(1);
    expect(await readMarker(swept)).toEqual(CLEARED_MARKER);
    expect(await readMarker(sweptOrgLive)).toEqual(STAGED_MARKER);
    expect(await readMarker(spared)).toEqual(STAGED_MARKER);
  });

  it("spares a sequence whose next chunk lands between the select and the update", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const resuming = await seedStagedSequence(
      organizationId,
      user.id,
      "resuming",
      JUST_OUTSIDE_TTL
    );
    const cutoff = new Date(NOW.getTime() - TTL_MS);

    const [candidate] = await withDb((db) =>
      selectOrphanedChunkMarkerCandidates(db, cutoff, organizationId)
    );
    await withDb((db) =>
      db.sessionDetail.update({
        where: { artifactId: resuming },
        data: { lastSyncedAt: NOW, pendingChunkReceived: 2 },
        select: { artifactId: true },
      })
    );

    const outcome = await withDb.tx((tx) =>
      clearOrphanedChunkMarker(
        tx,
        candidate as NonNullable<typeof candidate>,
        cutoff,
        organizationId
      )
    );

    expect(outcome).toBe("spared");
    expect(await readMarker(resuming)).toEqual({
      ...STAGED_MARKER,
      pendingChunkReceived: 2,
    });
  });

  it("leaves the marker whole when an apply holds the session mid-sequence", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const contended = await seedStagedSequence(
      organizationId,
      user.id,
      "contended",
      JUST_OUTSIDE_TTL
    );
    const externalSessionId = await readExternalSessionId(contended);

    const applyHoldsLock = createDeferred();
    const sweepFinished = createDeferred();
    const apply = withDb.tx(
      async (tx) => {
        await acquireSessionAdvisoryLocks(
          tx,
          externalSessionId,
          IndexKeyOrigin.Wire
        );
        applyHoldsLock.resolve();
        await sweepFinished.promise;
        await tx.sessionDetail.update({
          where: { artifactId: contended },
          data: { lastSyncedAt: NOW, pendingChunkReceived: 2 },
          select: { artifactId: true },
        });
      },
      { timeout: HOLDER_TRANSACTION_TIMEOUT_MS }
    );

    let result: Awaited<
      ReturnType<typeof pendingChunkSweepService.runPendingChunkSweep>
    >;
    try {
      await applyHoldsLock.promise;
      result = await pendingChunkSweepService.runPendingChunkSweep(
        NOW,
        TTL_HOURS,
        organizationId
      );
    } finally {
      sweepFinished.resolve();
      await apply;
    }

    expect(await readMarker(contended)).toEqual({
      ...STAGED_MARKER,
      pendingChunkReceived: 2,
    });
    expect(result.cleared).toBe(0);
    expect(result.exitCode).toBe(0);
  });
});

function seedStagedSequence(
  organizationId: string,
  userId: string,
  label: string,
  lastSyncedAt: Date,
  ackContract: string | null = ROW_LEVEL_BAND
): Promise<string> {
  return createTestSessionDetail({
    organizationId,
    userId,
    label,
    lastSyncedAt,
    cost: { ...STAGED_MARKER, pendingChunkAckContract: ackContract },
  });
}

const HOLDER_TRANSACTION_TIMEOUT_MS = 10_000;

function createDeferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function readExternalSessionId(artifactId: string): Promise<string> {
  return withDb(async (db) => {
    const row = await db.sessionDetail.findUniqueOrThrow({
      where: { artifactId },
      select: { externalSessionId: true },
    });
    return row.externalSessionId;
  });
}

async function resumedTailGatingInput(
  artifactId: string
): Promise<ChunkGatingInput> {
  const row = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: { artifactId },
      select: {
        dataRevision: true,
        pendingChunkRevision: true,
        pendingChunkTotal: true,
        pendingChunkReceived: true,
      },
    })
  );
  return {
    incomingRevision: STAGED_MARKER.pendingChunkRevision,
    chunk: { index: 1, total: STAGED_MARKER.pendingChunkTotal },
    existingRevision: row.dataRevision,
    existingPendingRevision: row.pendingChunkRevision,
    existingPendingTotal: row.pendingChunkTotal,
    existingPendingReceived: row.pendingChunkReceived,
  };
}

async function readMarker(artifactId: string) {
  return await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: { artifactId },
      select: {
        pendingChunkRevision: true,
        pendingChunkTotal: true,
        pendingChunkReceived: true,
        pendingChunkAckContract: true,
      },
    })
  );
}
