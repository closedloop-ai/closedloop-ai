import assert from "node:assert/strict";
import {
  LaneGiveUpSource,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { test } from "vitest";
import { createOutboxWriters } from "../src/main/agent-sync/agent-session-outbox-writers.js";
import { SESSION_LANE_STALL_CEILING_MS } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { LaneEnvironmentalDeferGate } from "../src/main/sync/lane-environmental-defer.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const HOUR_MS = 60 * 60 * 1000;
const NOW_MS = Date.parse("2026-08-03T12:00:00.000Z");
const UPDATED_AT = "2026-06-08T12:00:00.000Z";
const RELAUNCH_COUNT = 4;
const PROCESS_UPTIME_MS = 7 * HOUR_MS;

test("ISS-9418: the session lane anchors its give-up stamp to the FIRST give-up, not to the latest dead-letter fold", async () => {
  const TARGET = "target-give-up-anchor";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([makeSyncedSession("early", UPDATED_AT)]);
  const outboxRowFor = (id: string) =>
    [...source.outbox.values()].find((r) => r.sourceKey === key && r.id === id);
  const service = makeServiceWithIdentity(
    source,
    () =>
      Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.IngestionFailed,
      }),
    TARGET
  );

  try {
    await runWithMockedNow(async ({ advance }) => {
      service.start();
      await flushAgentSessionSync();

      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
      const laneGaveUpAt = new Date(
        NOW_MS + SESSION_LANE_STALL_CEILING_MS + 1
      ).toISOString();
      if (outboxRowFor("early")?.status !== "dead_lettered") {
        throw new Error(
          "fixture: the first row must reach its per-row terminal path here"
        );
      }
      assert.deepEqual(
        source.laneRunWrites.at(-1),
        {
          sourceKey: key,
          run: {
            laneStalledSince: null,
            laneGaveUpAt,
            laneGaveUpReason: SyncReason.IngestionFailed,
            laneGaveUpSource: LaneGiveUpSource.RowCeiling,
          },
        },
        "the first row across the ceiling stamps the lane-level give-up"
      );
      const writesAtFirstGiveUp = source.laneRunWrites.length;

      source.upsert(makeSyncedSession("late", "2026-06-08T13:00:00.000Z"));
      advance(HOUR_MS);
      service.refresh();
      await flushAgentSessionSync();
      const lateStall = outboxRowFor("late")?.laneStalledSince;
      if (lateStall !== new Date(Date.now()).toISOString()) {
        throw new Error(
          `fixture: the second row must open its own stall clock now, got ${lateStall}`
        );
      }

      advance(SESSION_LANE_STALL_CEILING_MS + 1);
      service.refresh();
      await flushAgentSessionSync();
      if (outboxRowFor("late")?.status !== "dead_lettered") {
        throw new Error("fixture: the second fold must really have happened");
      }
      assert.equal(
        source.laneRunWrites.length,
        writesAtFirstGiveUp,
        "and it wrote NOTHING: the give-up is still anchored to the first one"
      );
      assert.equal(
        source.persistedSyncState(key)?.laneGaveUpAt,
        laneGaveUpAt,
        "so the column an operator reads still names when the lane gave up"
      );
    }, NOW_MS);
  } finally {
    service.stop();
  }
});

test("ISS-9418: a VERIFIED ACK clears the session lane's durable give-up", async () => {
  const TARGET = "target-give-up-clear";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const gaveUpAt = new Date(
    NOW_MS - SESSION_LANE_STALL_CEILING_MS
  ).toISOString();
  const source = new FakeSyncSource([
    makeSyncedSession("recovered", UPDATED_AT),
  ]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    laneStalledSince: new Date(
      NOW_MS - 2 * SESSION_LANE_STALL_CEILING_MS
    ).toISOString(),
    laneGaveUpAt: gaveUpAt,
    laneGaveUpReason: SyncReason.Unauthenticated,
    laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
  });
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const }),
    TARGET
  );

  try {
    await runWithMockedNow(async () => {
      service.start();
      await flushAgentSessionSync();
    }, NOW_MS);
  } finally {
    service.stop();
  }

  assert.deepEqual(
    source.laneRunWrites,
    [
      {
        sourceKey: key,
        run: {
          laneStalledSince: null,
          laneGaveUpAt: null,
          laneGaveUpReason: null,
          laneGaveUpSource: null,
        },
      },
    ],
    "the accepted batch clears the whole record, exactly once"
  );
  assert.equal(
    source.persistedSyncState(key)?.laneGaveUpAt,
    undefined,
    "and the column is genuinely NULL again, not merely written"
  );
});

test("ISS-9418: a lane that never gave up pays no give-up write at all", async () => {
  const TARGET = "target-give-up-healthy";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([makeSyncedSession("healthy", UPDATED_AT)]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
  });
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const }),
    TARGET
  );

  try {
    await runWithMockedNow(async () => {
      service.start();
      await flushAgentSessionSync();
      service.refresh();
      await flushAgentSessionSync();
    }, NOW_MS);
  } finally {
    service.stop();
  }

  assert.deepEqual(source.laneRunWrites, []);
});

async function outageAcrossRelaunches(
  source: FakeSyncSource,
  target: string
): Promise<void> {
  await runWithMockedNow(async ({ advance }) => {
    for (let launch = 0; launch < RELAUNCH_COUNT; launch += 1) {
      const service = makeServiceWithIdentity(
        source,
        () =>
          Promise.resolve({
            accepted: false as const,
            reason: DesktopAgentSessionsAckReason.Unauthenticated,
          }),
        target
      );
      try {
        service.start();
        await flushAgentSessionSync();
        advance(PROCESS_UPTIME_MS);
        service.refresh();
        await flushAgentSessionSync();
      } finally {
        service.stop();
      }
    }
  }, NOW_MS);
}

class StampOnlySyncSource extends FakeSyncSource {
  override recordLaneRun(
    sourceKey: string,
    run: Parameters<FakeSyncSource["recordLaneRun"]>[1]
  ): void {
    super.recordLaneRun(sourceKey, { ...run, laneStalledSince: null });
  }
}

test("ISS-10053: an outage spanning four relaunches reaches the 24h ceiling that no single process saw", async () => {
  const TARGET = "target-relaunch-ceiling";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([
    makeSyncedSession("stranded", UPDATED_AT),
  ]);

  await outageAcrossRelaunches(source, TARGET);

  const persisted = source.persistedSyncState(key);
  assert.equal(
    persisted?.laneGaveUpAt,
    new Date(NOW_MS + RELAUNCH_COUNT * PROCESS_UPTIME_MS).toISOString(),
    "the fourth process gives up, on an outage no single process was up for"
  );
  assert.equal(
    persisted?.laneGaveUpSource,
    LaneGiveUpSource.EnvironmentalGate,
    "and it is the LANE gate's give-up, so a later relaunch resumes it as a hold"
  );
  assert.equal(
    persisted?.laneStalledSince,
    new Date(NOW_MS).toISOString(),
    "still anchored to the outage's first failure, four processes back"
  );
});

test("ISS-10053: the SAME outage reaches no ceiling at all when the origin does not survive the relaunch", async () => {
  const TARGET = "target-relaunch-no-origin";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new StampOnlySyncSource([
    makeSyncedSession("stranded", UPDATED_AT),
  ]);

  await outageAcrossRelaunches(source, TARGET);

  assert.equal(
    source.persistedSyncState(key)?.laneGaveUpAt,
    undefined,
    "every launch opens a fresh run, so 28h of outage terminates nothing"
  );
});

test("ISS-10043: a relaunch resumes a GATE give-up as a hold and a ROW-CEILING one as nothing", async () => {
  const attemptsBySource = new Map<string, number>();
  const seeds = [
    {
      target: "target-resume-gate",
      source: LaneGiveUpSource.EnvironmentalGate,
    },
    { target: "target-resume-ceiling", source: LaneGiveUpSource.RowCeiling },
  ] as const;

  for (const seed of seeds) {
    const source = new FakeSyncSource([
      makeSyncedSession("queued", UPDATED_AT),
    ]);
    source.seedSyncState(buildAgentSessionSyncSourceKey(seed.target), {
      observedTopUpdatedAt: null,
      observedIdsAtTopUpdatedAt: [],
      laneStalledSince: new Date(
        NOW_MS - SESSION_LANE_STALL_CEILING_MS
      ).toISOString(),
      laneGaveUpAt: new Date(NOW_MS - 60_000).toISOString(),
      laneGaveUpReason: SyncReason.Unauthenticated,
      laneGaveUpSource: seed.source,
    });
    let attempts = 0;
    const service = makeServiceWithIdentity(
      source,
      () => {
        attempts += 1;
        return Promise.resolve({ accepted: true as const });
      },
      seed.target
    );
    try {
      await runWithMockedNow(async () => {
        service.start();
        await flushAgentSessionSync();
      }, NOW_MS);
    } finally {
      service.stop();
    }
    attemptsBySource.set(seed.source, attempts);
  }

  assert.equal(
    attemptsBySource.get(LaneGiveUpSource.EnvironmentalGate),
    0,
    "a lane-wide give-up is resumed, so the relaunch sends nothing inside its re-arm window"
  );
  assert.equal(
    attemptsBySource.get(LaneGiveUpSource.RowCeiling),
    1,
    "but a per-row ceiling is not lane-wide, so the relaunch keeps collecting"
  );
});

function settleLaneRunWrites(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

test("ISS-10043: a GATE give-up supersedes a row-ceiling stamp, and a later ceiling cannot demote it", async () => {
  const TARGET = "target-producer-precedence";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([]);
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));
  const gate = new LaneEnvironmentalDeferGate();
  writers.laneRun.adopt(gate, {}, NOW_MS);

  writers.laneRun.noteEnvironmentalOutcome(
    gate,
    gate.noteEnvironmentalFailure(NOW_MS),
    SyncReason.Unauthenticated
  );
  writers.laneRun.noteRowCeilingGiveUp(
    gate,
    NOW_MS + HOUR_MS,
    SyncReason.IngestionFailed
  );
  await settleLaneRunWrites();
  assert.equal(
    source.persistedSyncState(key)?.laneGaveUpSource,
    LaneGiveUpSource.RowCeiling,
    "the row ceiling fires first and records itself, because nothing else had"
  );

  const gaveUpAtMs = NOW_MS + SESSION_LANE_STALL_CEILING_MS + 1;
  writers.laneRun.noteEnvironmentalOutcome(
    gate,
    gate.noteEnvironmentalFailure(gaveUpAtMs),
    SyncReason.Unauthenticated
  );
  await settleLaneRunWrites();
  assert.deepEqual(
    {
      laneGaveUpAt: source.persistedSyncState(key)?.laneGaveUpAt,
      laneGaveUpSource: source.persistedSyncState(key)?.laneGaveUpSource,
      laneGaveUpReason: source.persistedSyncState(key)?.laneGaveUpReason,
    },
    {
      laneGaveUpAt: new Date(gaveUpAtMs).toISOString(),
      laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
      laneGaveUpReason: SyncReason.Unauthenticated,
    },
    "and the gate's own give-up replaces it, instant, producer and cause together"
  );

  const writesBeforeLateFold = source.laneRunWrites.length;
  writers.laneRun.noteRowCeilingGiveUp(
    gate,
    gaveUpAtMs + HOUR_MS,
    SyncReason.IngestionFailed
  );
  await settleLaneRunWrites();
  assert.equal(
    source.laneRunWrites.length,
    writesBeforeLateFold,
    "a staggered fold an hour later writes NOTHING: it cannot demote a lane-wide give-up"
  );
});

class DroppedFirstWriteSyncSource extends FakeSyncSource {
  private dropsLeft = 2;
  override recordLaneRun(
    sourceKey: string,
    run: Parameters<FakeSyncSource["recordLaneRun"]>[1]
  ): void {
    if (this.dropsLeft > 0) {
      this.dropsLeft -= 1;
      throw new Error("db host restarting");
    }
    super.recordLaneRun(sourceKey, run);
  }
}

test("ISS-10053: a dropped row-ceiling write is re-issued by the next staggered fold", async () => {
  const TARGET = "target-dropped-ceiling-write";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new DroppedFirstWriteSyncSource([]);
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));
  const gate = new LaneEnvironmentalDeferGate();
  writers.laneRun.adopt(gate, {}, NOW_MS);

  writers.laneRun.noteRowCeilingGiveUp(
    gate,
    NOW_MS,
    SyncReason.IngestionFailed
  );
  await settleLaneRunWrites();
  assert.equal(
    source.persistedSyncState(key)?.laneGaveUpAt,
    undefined,
    "the write and its re-attempt are both dropped, so nothing reached the row"
  );

  writers.laneRun.noteRowCeilingGiveUp(
    gate,
    NOW_MS + HOUR_MS,
    SyncReason.IngestionFailed
  );
  await settleLaneRunWrites();
  assert.deepEqual(
    {
      laneGaveUpAt: source.persistedSyncState(key)?.laneGaveUpAt,
      laneGaveUpSource: source.persistedSyncState(key)?.laneGaveUpSource,
    },
    {
      laneGaveUpAt: new Date(NOW_MS).toISOString(),
      laneGaveUpSource: LaneGiveUpSource.RowCeiling,
    },
    "the later fold re-issues the ANCHORED instant, not the one it noticed"
  );
});

test("ISS-10053: a REFUSED hydration cannot move the row's run origin forward or erase its give-up", async () => {
  const TARGET = "target-refused-hydration-evidence";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const seeded = {
    laneStalledSince: new Date(NOW_MS - 30 * HOUR_MS).toISOString(),
    laneGaveUpAt: new Date(NOW_MS - 6 * HOUR_MS).toISOString(),
    laneGaveUpReason: SyncReason.Unauthenticated,
    laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
  };
  const source = new FakeSyncSource([]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    ...seeded,
  });
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));
  const gate = new LaneEnvironmentalDeferGate();

  writers.laneRun.noteEnvironmentalOutcome(
    gate,
    gate.noteEnvironmentalFailure(NOW_MS),
    SyncReason.TransportUnavailable
  );
  writers.laneRun.adopt(gate, seeded, NOW_MS);
  writers.laneRun.noteEnvironmentalOutcome(
    gate,
    gate.noteEnvironmentalFailure(NOW_MS + 60_000),
    SyncReason.TransportUnavailable
  );
  await settleLaneRunWrites();

  const persisted = source.persistedSyncState(key);
  assert.deepEqual(
    {
      laneStalledSince: persisted?.laneStalledSince,
      laneGaveUpAt: persisted?.laneGaveUpAt,
      laneGaveUpReason: persisted?.laneGaveUpReason,
      laneGaveUpSource: persisted?.laneGaveUpSource,
    },
    seeded,
    "the outage the row records survives: refusing to adopt a run is not superseding it"
  );
  assert.deepEqual(
    source.laneRunWrites,
    [],
    "and no write was issued at all, because the merged record is what the row already held"
  );
});

test("ISS-10053: an unreadable run origin is NAMED rather than silently reopened", () => {
  const TARGET = "target-unreadable-origin";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([]);
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));
  gatewayLog.clear();

  writers.laneRun.adopt(
    new LaneEnvironmentalDeferGate(),
    { laneStalledSince: "0" },
    NOW_MS
  );

  const named = gatewayLog
    .getEntries()
    .filter((entry) => entry.message.includes("run-origin-unreadable"));
  gatewayLog.clear();
  assert.equal(
    named.length,
    1,
    "the corrupt column is named on the lane's own channel, under the name the component twin uses"
  );
  assert.ok(
    named[0]?.message.includes(
      "opens a fresh run rather than giving up on a duration it cannot substantiate"
    ),
    "and says what the lane did about it, which is what makes the line actionable"
  );
});

test("PLN-2028 D4: a REFUSED hydration leaves the live lane's give-up state alone", async () => {
  const TARGET = "target-refused-hydration";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([]);
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));
  const gate = new LaneEnvironmentalDeferGate();

  writers.laneRun.noteEnvironmentalOutcome(
    gate,
    gate.noteEnvironmentalFailure(NOW_MS),
    SyncReason.TransportUnavailable
  );
  writers.laneRun.adopt(
    gate,
    {
      laneStalledSince: new Date(
        NOW_MS - SESSION_LANE_STALL_CEILING_MS
      ).toISOString(),
      laneGaveUpAt: new Date(NOW_MS - HOUR_MS).toISOString(),
      laneGaveUpReason: SyncReason.Unauthenticated,
      laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
    },
    NOW_MS
  );
  writers.laneRun.noteRowCeilingGiveUp(
    gate,
    NOW_MS + HOUR_MS,
    SyncReason.IngestionFailed
  );
  await settleLaneRunWrites();

  assert.deepEqual(
    {
      laneGaveUpAt: source.persistedSyncState(key)?.laneGaveUpAt,
      laneGaveUpReason: source.persistedSyncState(key)?.laneGaveUpReason,
      laneGaveUpSource: source.persistedSyncState(key)?.laneGaveUpSource,
    },
    {
      laneGaveUpAt: new Date(NOW_MS + HOUR_MS).toISOString(),
      laneGaveUpReason: SyncReason.IngestionFailed,
      laneGaveUpSource: LaneGiveUpSource.RowCeiling,
    },
    "the ceiling this process actually crossed is recorded, cause and producer together"
  );
});

test("PLN-2028: the clear writes for an identity this lane never adopted", async () => {
  const TARGET = "target-clear-unadopted";
  const key = buildAgentSessionSyncSourceKey(TARGET);
  const source = new FakeSyncSource([]);
  source.seedSyncState(key, {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    laneStalledSince: new Date(NOW_MS - HOUR_MS).toISOString(),
    laneGaveUpAt: new Date(NOW_MS).toISOString(),
    laneGaveUpReason: SyncReason.IngestionFailed,
    laneGaveUpSource: LaneGiveUpSource.RowCeiling,
  });
  const writers = createOutboxWriters(() => ({ sourceKey: key, source }));

  writers.laneRun.clear();
  await settleLaneRunWrites();

  assert.deepEqual(
    source.laneRunWrites,
    [
      {
        sourceKey: key,
        run: {
          laneStalledSince: null,
          laneGaveUpAt: null,
          laneGaveUpReason: null,
          laneGaveUpSource: null,
        },
      },
    ],
    "the clear is issued although nothing consulted this row first"
  );
  assert.equal(
    source.persistedSyncState(key)?.laneGaveUpAt,
    undefined,
    "and the recovered lane's row genuinely carries no give-up"
  );
});
