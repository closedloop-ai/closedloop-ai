import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  type SealReleaseDeps,
  SentinelDeferralRelease,
} from "../src/main/agent-sync/agent-session-seal-release.js";
import {
  MAX_TRACKED_NEW_SESSIONS,
  StartupCatchUpWatermark,
} from "../src/main/agent-sync/agent-session-startup-catch-up.js";
import type { SessionDispositionDeps } from "../src/main/agent-sync/agent-session-sync-dispositions.js";
import { deferSentinelRevisionCandidates } from "../src/main/agent-sync/agent-session-sync-dispositions.js";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { makeSyncedSession } from "./fake-sync-source.js";

const SENTINEL_DEADLINE = 1_770_000_030_000;
const RATE_LIMIT_DEADLINE = 1_770_000_090_000;
const KEY_A = "agent_sessions:target-a";
const KEY_B = "agent_sessions:target-b";
const RELEASE_PASS = 7;
const LATER_PASS = RELEASE_PASS + 1;
const T0_MS = Date.parse("2026-11-16T10:00:00.000Z");
const BEFORE_T0 = "2026-11-16T09:00:00.000Z";
const AFTER_T0 = "2026-11-16T11:00:00.000Z";

describe("SentinelDeferralRelease", () => {
  it("clears the sentinel defer's own deadline and asks for a pass", () => {
    const { release, deps } = parked(["s1"]);
    assert.equal(release.release("s1", deps), true);
    assert.equal(deps.nextRetryAfterMs.has("s1"), false);
    assert.equal(release.release("s1", deps), false);
  });

  it("never erases a 429 or 408 backoff that replaced the sentinel deadline", () => {
    const { release, deps } = parked(["rate-limited", "timed-out"]);
    deps.nextRetryAfterMs.set("rate-limited", RATE_LIMIT_DEADLINE);
    deps.nextRetryAfterMs.set("timed-out", RATE_LIMIT_DEADLINE + 1);

    assert.equal(release.release("rate-limited", deps), false);
    assert.equal(release.release("timed-out", deps), false);
    assert.equal(
      deps.nextRetryAfterMs.get("rate-limited"),
      RATE_LIMIT_DEADLINE
    );
    assert.equal(
      deps.nextRetryAfterMs.get("timed-out"),
      RATE_LIMIT_DEADLINE + 1
    );
  });

  it("does nothing for an id it never recorded or a pinned chunk", () => {
    const { release, deps } = parked(["pinned"]);
    deps.nextRetryAfterMs.set("other-class", RATE_LIMIT_DEADLINE);
    const releaseDeps: SealReleaseDeps = {
      ...deps,
      pinnedChunkSessionId: "pinned",
    };

    assert.equal(release.release("other-class", releaseDeps), false);
    assert.equal(release.release("pinned", releaseDeps), false);
    assert.equal(deps.nextRetryAfterMs.get("other-class"), RATE_LIMIT_DEADLINE);
    assert.equal(deps.nextRetryAfterMs.get("pinned"), SENTINEL_DEADLINE);
  });

  it("reports an id the defer parks again after a seal released it, once", () => {
    const { release, deps } = parked(["released", "never-released"]);
    assert.equal(release.release("released", deps), true);

    deps.nextRetryAfterMs.set("released", SENTINEL_DEADLINE + 1);
    deps.nextRetryAfterMs.set("never-released", SENTINEL_DEADLINE + 1);
    assert.deepEqual(
      release.note(
        ["released", "never-released"],
        deps.nextRetryAfterMs,
        LATER_PASS
      ),
      ["released"]
    );
    assert.deepEqual(
      release.note(["released"], deps.nextRetryAfterMs, LATER_PASS),
      []
    );
    assert.equal(release.release("released", deps), true);
    assert.equal(deps.nextRetryAfterMs.has("released"), false);
  });

  it("a defer from a pass admitted before the release is lifted, not reported, and the mark waits for a later pass", () => {
    const { release, deps } = parked(["stale-read"]);
    assert.equal(release.release("stale-read", deps), true);

    deps.nextRetryAfterMs.set("stale-read", SENTINEL_DEADLINE + 1);
    assert.deepEqual(
      release.note(["stale-read"], deps.nextRetryAfterMs, RELEASE_PASS),
      []
    );
    assert.equal(deps.nextRetryAfterMs.has("stale-read"), false);

    deps.nextRetryAfterMs.set("stale-read", SENTINEL_DEADLINE + 2);
    assert.deepEqual(
      release.note(["stale-read"], deps.nextRetryAfterMs, LATER_PASS),
      ["stale-read"]
    );
    assert.equal(
      deps.nextRetryAfterMs.get("stale-read"),
      SENTINEL_DEADLINE + 2
    );
  });

  it("a release that changed nothing marks nothing", () => {
    const { release, deps } = parked(["rate-limited"]);
    deps.nextRetryAfterMs.set("rate-limited", RATE_LIMIT_DEADLINE);
    assert.equal(release.release("rate-limited", deps), false);
    assert.deepEqual(
      release.note(["rate-limited"], deps.nextRetryAfterMs, LATER_PASS),
      []
    );
  });

  it("forgets dequeued ids and resets with the identity, released marks included", () => {
    const { release, deps } = parked(["dequeued", "kept", "released"]);
    release.forget(["dequeued"]);
    assert.equal(release.release("dequeued", deps), false);

    assert.equal(release.release("released", deps), true);
    release.reset();
    assert.equal(release.release("kept", deps), false);
    assert.equal(deps.nextRetryAfterMs.get("kept"), SENTINEL_DEADLINE);
    assert.deepEqual(
      release.note(["released"], deps.nextRetryAfterMs, LATER_PASS),
      []
    );
  });

  it("forgetting a released id drops its mark", () => {
    const { release, deps } = parked(["delivered"]);
    assert.equal(release.release("delivered", deps), true);
    release.forget(["delivered"]);
    assert.deepEqual(
      release.note(["delivered"], deps.nextRetryAfterMs, LATER_PASS),
      []
    );
  });

  it("is fed by the sentinel defer itself, after the deadline is set", () => {
    const nextRetryAfterMs = new Map<string, number>();
    const noted: {
      ids: readonly string[];
      deadlines: (number | undefined)[];
    }[] = [];
    deferSentinelRevisionCandidates(
      {
        sessions: [
          {
            ...makeSyncedSession("mid-import", "2026-11-16T10:00:00.000Z"),
            dataRevision: DATA_REVISION_IMPORT_PENDING,
          },
          makeSyncedSession("sealed", "2026-11-16T10:01:00.000Z"),
        ],
      },
      dispositionDeps(nextRetryAfterMs, (ids) =>
        noted.push({
          ids,
          deadlines: ids.map((id) => nextRetryAfterMs.get(id)),
        })
      )
    );

    assert.equal(noted.length, 1);
    assert.deepEqual(noted[0]?.ids, ["mid-import"]);
    assert.notEqual(noted[0]?.deadlines[0], undefined);
  });
});

describe("StartupCatchUpWatermark", () => {
  it("snapshots once per source key and records one outcome per unit id, the first", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["s1", "s2", "s3"], T0_MS);
    watermark.noteFed(KEY_A, () => ["s1", "s2", "s3", "s4"], T0_MS);
    watermark.noteDelivered(["s1", "not-in-unit"]);
    watermark.noteLeftTotal(["s1"]);
    watermark.noteDeadLettered(["s1"]);
    watermark.noteDelivered(["s1"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 3,
      deliveredSessions: 1,
      complete: false,
    });
    watermark.noteDeadLettered(["s2"]);
    watermark.noteDelivered(["s2"]);
    watermark.noteLeftTotal(["s2"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 3,
      deliveredSessions: 1,
      complete: false,
    });
  });

  it("(a) a withheld session leaves the total: withheld plus delivered reaches N / N", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["withheld", "delivered"], T0_MS);
    watermark.noteLeftTotal(["withheld"]);
    watermark.noteDelivered(["delivered"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
  });

  it("(b) a dead letter stays in the total: one withheld, one dead-lettered and one delivered reads 1 / 2", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["withheld", "dead", "delivered"], T0_MS);
    watermark.noteLeftTotal(["withheld"]);
    watermark.noteDeadLettered(["dead"]);
    watermark.noteDelivered(["delivered"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 2,
      deliveredSessions: 1,
      complete: true,
    });
  });

  it("(c) ongoing traffic leaves the total: one ongoing and one delivered reaches 1 / 1", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["hot", "quiet"], T0_MS);
    watermark.noteLeftTotal(["hot"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 0,
      complete: false,
    });
    watermark.noteDelivered(["quiet"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
  });

  it("reads nothing for another key, and a new key starts a fresh unit", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["s1"], T0_MS);
    watermark.noteDelivered(["s1"]);
    assert.equal(watermark.read(KEY_B), null);
    assert.equal(watermark.read(null), null);

    watermark.noteFed(KEY_B, () => ["s1", "s2"], T0_MS);
    assert.equal(watermark.read(KEY_A), null);
    assert.deepEqual(watermark.read(KEY_B), {
      totalSessions: 2,
      deliveredSessions: 0,
      complete: false,
    });
  });

  it("reads the owed ids only to take a unit, never while one is open", () => {
    const watermark = new StartupCatchUpWatermark();
    let reads = 0;
    const owed = () => {
      reads += 1;
      return ["s1"];
    };
    watermark.noteFed(KEY_A, owed, T0_MS);
    watermark.noteFed(KEY_A, owed, T0_MS);
    assert.equal(reads, 1);
  });

  it("an empty unit is complete, and reset drops it", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => [], T0_MS);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 0,
      deliveredSessions: 0,
      complete: true,
    });
    watermark.reset();
    assert.equal(watermark.read(KEY_A), null);
  });

  it("a unit whose every id was withheld or ongoing is complete with a zero total", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["withheld", "ongoing"], T0_MS);
    watermark.noteLeftTotal(["withheld", "ongoing"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 0,
      deliveredSessions: 0,
      complete: true,
    });
  });

  it("after completion, takes a new unit of exactly the owed sessions created after unit 1, and none for older ones", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["hot"], T0_MS);
    watermark.noteDelivered(["hot"]);
    assert.equal(watermark.read(KEY_A)?.complete, true);

    watermark.noteRowsRead([
      { id: "hot", created_at: BEFORE_T0 },
      { id: "earlier-run", created_at: BEFORE_T0 },
      { id: "unfilled", created_at: null },
      { id: "unparsable", created_at: "not-a-date" },
    ]);
    watermark.noteFed(
      KEY_A,
      () => ["hot", "earlier-run", "unfilled", "unparsable"],
      T0_MS
    );
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });

    watermark.noteRowsRead([{ id: "new", created_at: AFTER_T0 }]);
    watermark.noteFed(KEY_A, () => ["hot", "earlier-run", "new"], T0_MS);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 0,
      complete: false,
    });
    watermark.noteDelivered(["new"]);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });

    watermark.noteRowsRead([{ id: "new", created_at: AFTER_T0 }]);
    watermark.noteFed(KEY_A, () => ["new"], T0_MS);
    assert.equal(watermark.read(KEY_A)?.complete, true);
    assert.equal(watermark.read(KEY_A)?.deliveredSessions, 1);
  });

  it("a new session settled while unit 1 was still open never opens a later unit", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => ["startup"], T0_MS);
    watermark.noteRowsRead([{ id: "new", created_at: AFTER_T0 }]);
    watermark.noteDelivered(["new"]);
    watermark.noteDelivered(["startup"]);
    watermark.noteRowsRead([{ id: "new", created_at: AFTER_T0 }]);
    watermark.noteFed(KEY_A, () => ["new"], T0_MS);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 1,
      deliveredSessions: 1,
      complete: true,
    });
  });

  it("a session that settled while its created_at was unfilled never opens a unit once an import fills it", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => [], T0_MS);
    watermark.noteRowsRead([{ id: "otel-first", created_at: null }]);
    watermark.noteDelivered(["otel-first"]);

    watermark.noteRowsRead([{ id: "otel-first", created_at: AFTER_T0 }]);
    watermark.noteFed(KEY_A, () => ["otel-first"], T0_MS);
    assert.deepEqual(watermark.read(KEY_A), {
      totalSessions: 0,
      deliveredSessions: 0,
      complete: true,
    });
  });

  it("rows read before unit 1 is taken mark nothing, and reset forgets the new sessions", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteRowsRead([{ id: "early", created_at: AFTER_T0 }]);
    watermark.noteFed(KEY_A, () => [], T0_MS);
    watermark.noteFed(KEY_A, () => ["early"], T0_MS);
    assert.equal(watermark.read(KEY_A)?.complete, true);

    watermark.noteRowsRead([{ id: "new", created_at: AFTER_T0 }]);
    watermark.reset();
    watermark.noteFed(KEY_A, () => [], T0_MS);
    watermark.noteFed(KEY_A, () => ["new"], T0_MS);
    assert.equal(watermark.read(KEY_A)?.complete, true);
  });

  it("caps each new-session set at MAX_TRACKED_NEW_SESSIONS, evicting the oldest", () => {
    const watermark = new StartupCatchUpWatermark();
    watermark.noteFed(KEY_A, () => [], T0_MS);
    const rows = Array.from(
      { length: MAX_TRACKED_NEW_SESSIONS + 1 },
      (_, n) => ({
        id: `new-${n}`,
        created_at: AFTER_T0,
      })
    );
    watermark.noteRowsRead(rows);
    watermark.noteFed(KEY_A, () => ["new-0"], T0_MS);
    assert.equal(watermark.read(KEY_A)?.complete, true);
    watermark.noteFed(KEY_A, () => [`new-${MAX_TRACKED_NEW_SESSIONS}`], T0_MS);
    assert.equal(watermark.read(KEY_A)?.complete, false);
  });
});

function parked(ids: readonly string[]): {
  release: SentinelDeferralRelease;
  deps: SealReleaseDeps;
} {
  const nextRetryAfterMs = new Map<string, number>(
    ids.map((id) => [id, SENTINEL_DEADLINE])
  );
  const release = new SentinelDeferralRelease();
  release.note(ids, nextRetryAfterMs, RELEASE_PASS);
  return {
    release,
    deps: {
      nextRetryAfterMs,
      pinnedChunkSessionId: null,
      passSeq: RELEASE_PASS,
    },
  };
}

function dispositionDeps(
  nextRetryAfterMs: Map<string, number>,
  noteSentinelDeferred: (ids: readonly string[]) => void
): SessionDispositionDeps {
  return {
    nextRetryAfterMs,
    noteSentinelDeferred,
    clearFailureStateForId: () => undefined,
    markDeadLettered: () => undefined,
    dequeue: () => undefined,
    queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
    logWarn: () => undefined,
    logInfo: () => undefined,
    emitDeadLetterTelemetry: () => undefined,
    persistCursorIfCaughtUp: () => undefined,
    scheduleImmediateDrainIfReadyWorkRemains: () => undefined,
    isTracked: () => false,
    feedIntoBackfillQueue: () => 0,
    onDurableWorkQueued: () => undefined,
    parkForeignOutboxRows: () => undefined,
    markOutboxWithheld: () => undefined,
    isCurrentSourceState: () => true,
    readSourceKey: () => KEY_A,
  };
}
