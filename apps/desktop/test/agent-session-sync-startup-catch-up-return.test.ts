import assert from "node:assert/strict";
import { afterEach, describe, it } from "vitest";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import {
  everyRevisionSealed,
  holdSends,
  pumpUntil,
  recordSends,
  type SentSession,
  sealSession,
  sentIds,
  startService,
  stopRunningServices,
  TARGET_A,
  withRevision,
} from "./agent-session-startup-catch-up-fixtures.js";
import {
  makeIdleSession,
  makeUnchunkableOversizedSession,
  pumpSyncDrainTurn,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

afterEach(() => {
  stopRunningServices();
});

describe("ISS-14255 option B: the bar returns only for never-settled sessions", () => {
  it("after completion, a never-settled session opens a new unit, which closes on that session's delivery", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("first", "2026-11-16T10:00:00.000Z"),
    ]);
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
      "the startup unit completes"
    );

    holding = true;
    source.setCreatedAt("new", afterNow());
    source.upsert(makeSyncedSession("new", "2026-11-16T10:05:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the never-settled session is on the wire"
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
    assert.deepEqual(sends, ["first", "new"]);
  });

  it("a placeholder row with no created_at, idle-withheld after the startup unit, stays settled when filled and substantive, and still uploads", async () => {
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

    source.upsert(makeIdleSession("placeholder", "2026-11-16T10:00:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () =>
        hydrateCount(source, "placeholder") > 0 &&
        service.getSyncProgress().caughtUp,
      "the placeholder is read, withheld, and the lane drains"
    );
    assert.deepEqual(sends, []);

    holding = true;
    source.setCreatedAt("placeholder", afterNow());
    source.upsert(makeSyncedSession("placeholder", "2026-11-16T10:01:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the now-substantive placeholder is on the wire"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);
    assert.equal(
      service.getSyncProgress().startupCatchUp?.deliveredSessions,
      0
    );
    held.release();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp,
      "it uploads in the background"
    );
    assert.deepEqual(sends, ["placeholder"]);
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);
  });

  it("a session withheld before the startup unit that becomes owed after it completes does not reopen the unit", async () => {
    const top = "2026-11-16T10:00:00.000Z";
    const key = buildAgentSessionSyncSourceKey(TARGET_A);
    const source = new FakeSyncSource([
      makeIdleSession("withheld-earlier", top),
    ]);
    source.setCreatedAt("withheld-earlier", "2026-11-15T08:00:00.000Z");
    source.seedSyncState(key, {
      observedTopUpdatedAt: top,
      observedIdsAtTopUpdatedAt: ["withheld-earlier"],
    });
    source.seedOutbox(key, "withheld-earlier", "withheld");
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
      "the startup unit (nothing owed) completes"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.totalSessions, 0);

    holding = true;
    source.upsert(
      makeSyncedSession("withheld-earlier", "2026-11-16T10:01:00.000Z")
    );
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the now-substantive session is on the wire"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 0,
      deliveredSessions: 0,
      complete: true,
    });
    held.release();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp,
      "it syncs in the background"
    );
    assert.deepEqual(sends, ["withheld-earlier"]);
  });

  it("after a restart, a session delivered in a prior run that gets a new write does not reopen the unit", async () => {
    const top = "2026-11-16T10:00:00.000Z";
    const source = new FakeSyncSource([makeSyncedSession("prior-run", top)]);
    source.setCreatedAt("prior-run", "2026-11-15T08:00:00.000Z");
    source.seedSyncState(buildAgentSessionSyncSourceKey(TARGET_A), {
      observedTopUpdatedAt: top,
      observedIdsAtTopUpdatedAt: ["prior-run"],
    });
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
      "the resumed startup unit (nothing owed) completes"
    );

    holding = true;
    source.upsert(makeSyncedSession("prior-run", "2026-11-16T10:01:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the prior-run session's new write is on the wire"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 0,
      deliveredSessions: 0,
      complete: true,
    });
    held.release();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp,
      "the write syncs in the background"
    );
    assert.deepEqual(sends, ["prior-run"]);
  });

  it("a re-pend of a settled hot session does not reopen the unit", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("hot", "2026-11-16T10:00:00.000Z"),
    ]);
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
      "the hot session settles in the startup unit"
    );

    holding = true;
    source.upsert(makeSyncedSession("hot", "2026-11-16T10:01:00.000Z"));
    service.notifyLocalSessionActivity();
    await pumpUntil(
      () => held.waitingCount() === 1,
      "the re-pended hot session is on the wire"
    );
    assert.equal(service.getSyncProgress().caughtUp, false);
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
    held.release();
    await pumpUntil(
      () => service.getSyncProgress().caughtUp,
      "the re-pend drains in the background"
    );
    assert.deepEqual(sends, ["hot", "hot"]);
  });
});

describe("ISS-14255 bound: a session that keeps losing the seal race still settles", () => {
  it("completes within one seal cycle per id, sends nothing below revision 1, and still delivers a later sealed revision", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("quiet", "2026-11-16T10:00:00.000Z"),
      withRevision(
        makeSyncedSession("hot-1", "2026-11-16T10:01:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      ),
      withRevision(
        makeSyncedSession("hot-2", "2026-11-16T10:02:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      ),
    ]);
    const sent: SentSession[] = [];
    const service = startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.deliveredSessions === 1,
      "the quiet session delivers while both hot ones are parked"
    );
    const reDeferred = (id: string) => {
      const before = hydrateCount(source, id);
      return pumpUntil(
        () => hydrateCount(source, id) > before,
        `${id} is hydrated again after its release`
      );
    };

    const hot1Rehydrated = reDeferred("hot-1");
    service.noteSessionSealed("hot-1");
    await hot1Rehydrated;
    await settleTurns();
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 2,
      deliveredSessions: 1,
      complete: false,
    });

    const hot2Rehydrated = reDeferred("hot-2");
    service.noteSessionSealed("hot-2");
    await hot2Rehydrated;
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the unit completes after one seal cycle per hot id"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
    assert.deepEqual(sentIds(sent), ["quiet"]);
    assert.equal(service.getSyncProgress().caughtUp, false);

    sealSession(source, "hot-1", "2026-11-16T10:01:00.000Z");
    service.noteSessionSealed("hot-1");
    await pumpUntil(
      () => sentIds(sent).includes("hot-1"),
      "hot-1's later sealed revision is delivered"
    );
    assert.ok(everyRevisionSealed(sent), "no payload carried a sentinel");
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, true);
  });

  it("a session parked again with no release in between stays open in the unit", async () => {
    const source = new FakeSyncSource([
      withRevision(
        makeSyncedSession("hot", "2026-11-16T10:00:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      ),
    ]);
    const service = startService(source, () => TARGET_A, recordSends([]));
    await pumpUntil(
      () => hydrateCount(source, "hot") > 0,
      "the hot session is hydrated and parked"
    );
    source.upsert(
      withRevision(
        makeSyncedSession("hot", "2026-11-16T10:01:00.000Z"),
        DATA_REVISION_IMPORT_PENDING
      )
    );
    service.notifyLocalSessionActivity();
    await settleTurns();
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 0,
      complete: false,
    });
  });
});

describe("ISS-14255 v6 counter: what leaves the startup unit's total", () => {
  it("(a) a withheld session leaves the total: withheld plus delivered reaches N / N", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("delivered", "2026-11-16T10:00:00.000Z"),
      makeIdleSession("withheld", "2026-11-16T10:01:00.000Z"),
    ]);
    const sent: SentSession[] = [];
    const service = startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the startup unit completes"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
    assert.deepEqual(sentIds(sent), ["delivered"]);
    assert.equal(service.getSyncProgress().deadLetteredSessions, 0);
  });

  it("(b) a dead letter stays in the total: one withheld, one dead-lettered and one delivered reads 1 / 2", async () => {
    const source = new FakeSyncSource([
      makeSyncedSession("delivered", "2026-11-16T10:00:00.000Z"),
      makeIdleSession("withheld", "2026-11-16T10:01:00.000Z"),
      makeUnchunkableOversizedSession("dead", "2026-11-16T10:02:00.000Z"),
    ]);
    const sent: SentSession[] = [];
    const service = startService(source, () => TARGET_A, recordSends(sent));
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the startup unit completes"
    );
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 2,
      deliveredSessions: 1,
      complete: true,
    });
    assert.equal(service.getSyncProgress().deadLetteredSessions, 1);
    assert.deepEqual(sentIds(sent), ["delivered"]);
  });

  it("(c) ongoing traffic leaves the total: one ongoing and one delivered reaches 1 / 1, and the ongoing session keeps syncing", async () => {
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
      () => service.getSyncProgress().startupCatchUp?.deliveredSessions === 1,
      "the quiet session delivers while the hot one is parked"
    );
    assert.equal(service.getSyncProgress().startupCatchUp?.complete, false);

    const before = hydrateCount(source, "hot");
    service.noteSessionSealed("hot");
    await pumpUntil(
      () => service.getSyncProgress().startupCatchUp?.complete === true,
      "the hot session settles as ongoing traffic"
    );
    assert.ok(hydrateCount(source, "hot") > before);
    assert.deepEqual(service.getSyncProgress().startupCatchUp, {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
    assert.deepEqual(sentIds(sent), ["quiet"]);

    sealSession(source, "hot", "2026-11-16T10:01:00.000Z");
    service.noteSessionSealed("hot");
    await pumpUntil(
      () => sentIds(sent).includes("hot"),
      "the ongoing session keeps syncing"
    );
    assert.ok(everyRevisionSealed(sent));
  });
});

function afterNow(): string {
  return new Date(Date.now() + 60_000).toISOString();
}

function hydrateCount(source: FakeSyncSource, id: string): number {
  return source.loadSyncedSessionIds.flat().filter((loaded) => loaded === id)
    .length;
}

async function settleTurns(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await pumpSyncDrainTurn();
  }
}
