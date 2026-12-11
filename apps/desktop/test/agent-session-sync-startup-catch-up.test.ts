import assert from "node:assert/strict";
import { afterEach, describe, it } from "vitest";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import {
  everyRevisionSealed,
  holdSends,
  PassCountingSource,
  pumpUntil,
  recordSends,
  type SentSession,
  sealSession,
  sentIds,
  startService,
  stopRunningServices,
  TARGET_A,
  TARGET_B,
  withRevision,
} from "./agent-session-startup-catch-up-fixtures.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

afterEach(() => {
  stopRunningServices();
});

describe("ISS-14255 startup catch-up: the snapshot is the full owed count", () => {
  it("a cold start reports every enumerated session, never 0, then completes on the acks", async () => {
    const source = new FakeSyncSource(
      ["a", "b", "c", "d", "e"].map((id, index) =>
        makeSyncedSession(id, `2026-11-16T10:0${index}:00.000Z`)
      )
    );
    const gate = holdSends();
    const service = startService(source, () => TARGET_A, gate.send);

    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp !== undefined,
      "the first pass feeds the queues"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 5,
      deliveredSessions: 0,
      complete: false,
    });

    gate.release();
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "every snapshot session settles"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 5,
      deliveredSessions: 5,
      complete: true,
    });
  });

  it("a warm restart counts the resumed pending rows AND the rows changed since the persisted cursor", async () => {
    const top = "2026-11-16T10:05:00.000Z";
    const source = new FakeSyncSource([
      makeSyncedSession("synced-earlier", "2026-11-16T10:00:00.000Z"),
      makeSyncedSession("still-pending", "2026-11-16T10:01:00.000Z"),
      makeSyncedSession("top", top),
      makeSyncedSession("changed-1", "2026-11-16T10:06:00.000Z"),
      makeSyncedSession("changed-2", "2026-11-16T10:07:00.000Z"),
    ]);
    const key = buildAgentSessionSyncSourceKey(TARGET_A);
    source.seedSyncState(key, {
      observedTopUpdatedAt: top,
      observedIdsAtTopUpdatedAt: ["top"],
    });
    source.seedOutbox(key, "still-pending");
    const gate = holdSends();
    const service = startService(source, () => TARGET_A, gate.send);

    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp !== undefined,
      "the resumed pass feeds the queues"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.totalSessions, 3);

    gate.release();
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the resumed catch-up completes"
    );
  });
});

describe("ISS-14255 startup catch-up: a hot session cannot hold it open", () => {
  it("a quiet session settles on its own, the hot one on its first sealed delivery, and later writes never re-open it", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("quiet", "2026-11-16T10:00:00.000Z"),
      withRevision(
        makeSyncedSession("hot", "2026-11-16T10:01:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      ),
    ]);
    const sent: SentSession[] = [];
    const service = startService(source, () => TARGET_A, recordSends(sent));

    await pumpUntil(
      () => sentIds(sent).includes("quiet"),
      "the quiet session uploads while the hot one is mid-import"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 2,
      deliveredSessions: 1,
      complete: false,
    });
    assert.ok(!sentIds(sent).includes("hot"), "the sentinel row is held");

    sealSession(source, "hot", "2026-11-16T10:01:00.000Z");
    service.noteSessionSealed("hot");
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the hot session settles on its first sealed delivery"
    );
    assert.equal(sentIds(sent).filter((id) => id === "hot").length, 1);

    source.upsert(
      withRevision(
        makeSyncedSession("hot", "2026-11-16T10:02:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      )
    );
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp === false,
      "the new write re-pends the hot session"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);

    sealSession(source, "hot", "2026-11-16T10:02:00.000Z");
    service.noteSessionSealed("hot");
    await pumpUntil(
      () => sentIds(sent).filter((id) => id === "hot").length === 2,
      "the later sealed revision is delivered"
    );
    assert.ok(
      everyRevisionSealed(sent),
      "no payload ever carried a sentinel revision"
    );
  });

  it("a seal for a session the sentinel defer never parked schedules nothing", async () => {
    const source = new PassCountingSource([
      makeSyncedSession("only", "2026-11-16T10:00:00.000Z"),
    ]);
    const sent: SentSession[] = [];
    const service = startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () => service.getSyncProgress().caughtUp,
      "the lane drains"
    );
    const passesBefore = source.incrementalReads;

    service.noteSessionSealed("only");
    service.noteSessionSealed("never-seen");
    for (let turn = 0; turn < 5; turn += 1) {
      await pumpSyncDrainTurn();
    }

    assert.equal(source.incrementalReads, passesBefore);
    assert.deepEqual(sentIds(sent), ["only"]);
  });

  it("a release lost to an app quit leaves the durable row, which ships after the seal on restart", async () => {
    const updatedAt = "2026-11-16T10:00:00.000Z";
    const source = new FakeSyncSource([
      withRevision(
        makeSyncedSession("mid-import", updatedAt),
        DATA_REVISION_IMPORT_PENDING
      ),
    ]);
    const sent: SentSession[] = [];
    const first = startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () =>
        source
          .pendingOutboxIds(buildAgentSessionSyncSourceKey(TARGET_A))
          .includes("mid-import"),
      "the held row is durably pending"
    );
    first.stop();
    sealSession(source, "mid-import", updatedAt);

    startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () => sentIds(sent).includes("mid-import"),
      "the restarted lane ships the sealed row"
    );
  });
});

describe("ISS-14255 startup catch-up: empty store, then a first session", () => {
  it("a session created after an empty unit 1 opens a new unit through the backfill walk, held on its first upload, and it closes on delivery", async () => {
    const source = new FakeSyncSource([]);
    const held = holdSends();
    let holding = false;
    const sends: string[] = [];
    const service = startService(
      source,
      () => TARGET_A,
      (batch) => {
        sends.push(...sentIds(batch.sessions));
        return holding ? held.send() : Promise.resolve({ accepted: true });
      }
    );
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the empty startup unit completes"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.totalSessions, 0);

    holding = true;
    source.setCreatedAt("first", new Date(Date.now() + 60_000).toISOString());
    source.upsert(makeSyncedSession("first", "2026-11-16T10:00:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the first session's upload is on the wire"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 0,
      complete: false,
    });

    held.release();
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the new unit closes on delivery"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
    assert.deepEqual(sends, ["first"]);
  });
});

describe("ISS-14255 startup catch-up: identity", () => {
  it("a compute-target switch drops the snapshot; the new identity measures its own corpus with no leak", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("s1", "2026-11-16T10:00:00.000Z"),
      makeSyncedSession("s2", "2026-11-16T10:01:00.000Z"),
    ]);
    let target = TARGET_A;
    const gate = holdSends();
    const service = startService(source, () => target, gate.send);
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp !== undefined,
      "identity A's snapshot"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.totalSessions, 2);

    target = TARGET_B;
    assert.equal(service.getSyncProgress().startupCatchUp, undefined);

    gate.release();
    await pumpUntil(
      () => gate.waitingCount() === 0,
      "the superseded batch settles"
    );
    for (let turn = 0; turn < 5; turn += 1) {
      await pumpSyncDrainTurn();
    }
    source.upsert(makeSyncedSession("s3", "2026-11-16T10:02:00.000Z"));
    service.refresh();
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "identity B's own catch-up completes"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 3,
      deliveredSessions: 3,
      complete: true,
    });
  });

  it("a source reset clears the snapshot, and the next fed pass takes a fresh one", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("s1", "2026-11-16T10:00:00.000Z"),
    ]);
    const service = startService(source, () => TARGET_A, recordSends([]));
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the first catch-up completes"
    );

    service.resetSourceState();
    assert.equal(service.getSyncProgress().startupCatchUp, undefined);
  });
});
