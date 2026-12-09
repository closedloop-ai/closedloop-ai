import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { DATA_REVISION_ATTRIBUTION } from "../src/main/collectors/engine/data-revision.js";
import {
  countPendingAttributionEvidenceResend,
  recordAttributionEvidenceResendDelivery,
  resendAttributionEvidenceWindow,
} from "../src/main/database/attribution-evidence-resend.js";
import { ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP } from "../src/main/database/attribution-evidence-resend-contract.js";
import { createDbStoreOps } from "../src/main/database/db-host/db-store-ops.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS,
  createAttributionEvidenceResendTrigger,
} from "../src/main/parse-policy/attribution-evidence-resend-trigger.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  ackOutboxRows,
  clockAt,
  type Db,
  outboxRows,
  type Seed,
  SOURCE_KEY,
  seedOutboxRow,
  setEvidenceDigest,
  withStore,
} from "./support/attribution-evidence-resend-store.js";

const UPDATED_AT = "2026-10-30T18:00:00.000Z";
const WINDOW_END = "2026-11-01T12:01:00.000Z";
const CHECK_AT = "2026-11-01T13:00:00.000Z";
const CONFIRM_MS = 360_000;
const RUN = "run-1";
const DELIVERY_RECORD_FAILED_RE =
  /^attribution evidence resend delivery record failed \(ISS-13483\): store busy$/;

function seeds(...ids: string[]): Seed[] {
  return ids.map((id) => ({
    id,
    dataRevision: DATA_REVISION_ATTRIBUTION,
    updatedAt: UPDATED_AT,
    withEvidence: true,
  }));
}

type DeliveryRow = {
  session_id: string;
  digest: string;
  run_id: string;
  acked_seen_at: string | null;
  confirmed_at: string | null;
};

async function deliveryRows(db: Db): Promise<DeliveryRow[]> {
  return await db.prisma.read((reader) =>
    reader.$queryRawUnsafe<DeliveryRow[]>(
      "SELECT session_id, digest, run_id, acked_seen_at, confirmed_at FROM attribution_evidence_resend_delivery ORDER BY session_id"
    )
  );
}

function plusMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}

async function check(db: Db, runId: string, at: string): Promise<void> {
  await recordAttributionEvidenceResendDelivery(db.prisma, {
    runId,
    confirmBefore: plusMs(at, -CONFIRM_MS),
    now: clockAt(at),
  });
}

async function pass(db: Db, runId: string) {
  return await resendAttributionEvidenceWindow(db.prisma, {
    windowEnd: WINDOW_END,
    runId,
    log: () => undefined,
  });
}

async function processRun(
  db: Db,
  input: {
    checks: number;
    afterFirstPass: string[];
    onCheck?: (
      checkNumber: number,
      setAnswer: (on: boolean | undefined) => void
    ) => void;
  }
): Promise<{ recorded: boolean; requeuedByPass: number[] }> {
  let clock = Date.now() - 3_600_000;
  let checksMade = 0;
  const requeuedByPass: number[] = [];
  let verdict: boolean | undefined = true;
  let recorded = false;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  let done: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });
  const trigger = createAttributionEvidenceResendTrigger({
    readVerdict: () => verdict,
    attributionPolicyOn: () => true,
    ownersDerived: () => true,
    subscribeVerdict: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeOwnersDerived: () => () => undefined,
    state: {
      readEnqueued: () => recorded,
      markEnqueued: () => {
        recorded = true;
      },
    },
    resend: async (windowEnd, runId) => {
      const result = await resendAttributionEvidenceWindow(db.prisma, {
        windowEnd,
        runId,
        log: () => undefined,
      });
      if (requeuedByPass.length === 0) {
        await ackOutboxRows(db, input.afterFirstPass);
      }
      requeuedByPass.push(result.requeued);
      return result.sourceKeys;
    },
    recordDelivered: (runId, confirmBefore) =>
      recordAttributionEvidenceResendDelivery(db.prisma, {
        runId,
        confirmBefore,
        now: () => new Date(clock),
      }),
    countPending: async (windowEnd, sourceKeys) => {
      checksMade += 1;
      clock += CONFIRM_MS;
      input.onCheck?.(checksMade, (on) => {
        verdict = on;
        emit();
      });
      if (checksMade >= input.checks) {
        done();
      }
      return (
        await countPendingAttributionEvidenceResend(db.prisma, {
          windowEnd,
          sourceKeys,
        })
      ).pending;
    },
    isClosed: () => false,
    log: () => undefined,
    settleMs: 1,
    jitterMs: () => 0,
    drainPollMs: 1,
    confirmMs: CONFIRM_MS,
    now: () => new Date(clock),
  });
  try {
    await finished;
  } finally {
    trigger.dispose();
  }
  return { recorded, requeuedByPass };
}

describe("ISS-13922 a resend run cut short is resumed, not repeated", () => {
  test("the next run queues only what the first did not see delivered and confirmed", {
    timeout: 20_000,
  }, async () => {
    await withStore(
      {
        seeds: seeds("delivered", "still-pending", "acked-late"),
        laneSynced: true,
      },
      async (db) => {
        const first = await processRun(db, {
          checks: 2,
          afterFirstPass: ["delivered"],
        });
        assert.equal(first.recorded, false, "the first run never completed");
        await ackOutboxRows(db, ["acked-late"]);

        const second = await pass(db, "run-2");

        assert.equal(second.requeued, 2);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => [row.id, row.status]),
          [
            ["acked-late", OutboxStatus.Pending],
            ["still-pending", OutboxStatus.Pending],
          ],
          "the delivered session is not queued again"
        );
      }
    );
  });

  test("an ack seen just before the answer left on is not trusted: the run after it sends the session again", {
    timeout: 20_000,
  }, async () => {
    await withStore(
      { seeds: seeds("acked", "still-pending"), laneSynced: true },
      async (db) => {
        const run = await processRun(db, {
          checks: 2,
          afterFirstPass: ["acked"],
          onCheck: (checkNumber, setAnswer) => {
            if (checkNumber === 1) {
              setAnswer(undefined);
              setAnswer(true);
            }
          },
        });

        assert.deepEqual(run.requeuedByPass, [2, 2]);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => [row.id, row.status]),
          [
            ["acked", OutboxStatus.Pending],
            ["still-pending", OutboxStatus.Pending],
          ]
        );
      }
    );
  });
});

describe("ISS-13922 per-session delivery record", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a session is seen delivered only once no outbox row for it remains, under any key", {
    timeout: 20_000,
  }, async () => {
    const otherKey = buildAgentSessionSyncSourceKey("target-retired");
    await withStore(
      {
        seeds: seeds("acked", "pending", "withheld", "dead", "re-keyed"),
        laneSynced: true,
      },
      async (db) => {
        await pass(db, RUN);
        await ackOutboxRows(db, ["acked", "re-keyed"]);
        await seedOutboxRow(db, {
          id: "re-keyed",
          status: OutboxStatus.Pending,
          sourceKey: otherKey,
        });
        for (const [id, status] of [
          ["withheld", OutboxStatus.Withheld],
          ["dead", OutboxStatus.DeadLettered],
        ] as const) {
          await db.run(
            "UPDATE agent_session_sync_outbox SET status = $1 WHERE external_session_id = $2",
            status,
            id
          );
        }

        await check(db, RUN, CHECK_AT);

        assert.deepEqual(
          (await deliveryRows(db)).map((row) => [
            row.session_id,
            row.acked_seen_at,
          ]),
          [
            ["acked", CHECK_AT],
            ["dead", null],
            ["pending", null],
            ["re-keyed", null],
            ["withheld", null],
          ]
        );
      }
    );
  });

  test("confirms only the run's own sessions, and only a confirm period after they were seen gone", {
    timeout: 20_000,
  }, async () => {
    await withStore(
      { seeds: seeds("a", "b"), laneSynced: true },
      async (db) => {
        await pass(db, RUN);
        await ackOutboxRows(db, ["a", "b"]);

        await check(db, "another-run", CHECK_AT);
        assert.deepEqual(
          (await deliveryRows(db)).map((row) => row.acked_seen_at),
          [null, null],
          "another run's check touches nothing"
        );

        await check(db, RUN, CHECK_AT);
        await check(db, RUN, plusMs(CHECK_AT, CONFIRM_MS - 1));
        assert.deepEqual(
          (await deliveryRows(db)).map((row) => row.confirmed_at),
          [null, null],
          "not yet a confirm period after it was seen gone"
        );
        assert.deepEqual(await pass(db, "run-2"), {
          requeued: 2,
          sourceKeys: [SOURCE_KEY],
        });
        await ackOutboxRows(db, ["a", "b"]);

        await check(db, "run-2", CHECK_AT);
        await check(db, "run-2", plusMs(CHECK_AT, CONFIRM_MS));
        assert.deepEqual(
          (await deliveryRows(db)).map((row) => [row.run_id, row.confirmed_at]),
          [
            ["run-2", plusMs(CHECK_AT, CONFIRM_MS)],
            ["run-2", plusMs(CHECK_AT, CONFIRM_MS)],
          ]
        );
      }
    );
  });

  test("a check whose write waits in the queue past a later ack stamps the session when the write runs, so the wait does not count toward its confirm period", {
    timeout: 20_000,
  }, async () => {
    const ackedAt = plusMs(CHECK_AT, 120_000);
    await withStore({ seeds: seeds("a"), laneSynced: true }, async (db) => {
      await pass(db, RUN);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(CHECK_AT));
      let releaseQueue: () => void = () => undefined;
      const queueHeld = new Promise<void>((resolve) => {
        releaseQueue = resolve;
      });
      const ackClear = db.prisma.write(async (writer) => {
        await queueHeld;
        await writer.$executeRawUnsafe(
          "DELETE FROM agent_session_sync_outbox WHERE source_key = $1 AND external_session_id = $2",
          SOURCE_KEY,
          "a"
        );
      });
      const queuedCheck = recordAttributionEvidenceResendDelivery(db.prisma, {
        runId: RUN,
        confirmBefore: plusMs(CHECK_AT, -CONFIRM_MS),
      });
      vi.setSystemTime(new Date(ackedAt));
      releaseQueue();
      await Promise.all([ackClear, queuedCheck]);

      assert.equal((await deliveryRows(db))[0]?.acked_seen_at, ackedAt);

      vi.setSystemTime(new Date(plusMs(CHECK_AT, CONFIRM_MS)));
      await recordAttributionEvidenceResendDelivery(db.prisma, {
        runId: RUN,
        confirmBefore: CHECK_AT,
      });
      assert.equal(
        (await deliveryRows(db))[0]?.confirmed_at,
        null,
        "a confirm period after the queued check, but not after the ack"
      );

      vi.setSystemTime(new Date(plusMs(ackedAt, CONFIRM_MS)));
      await recordAttributionEvidenceResendDelivery(db.prisma, {
        runId: RUN,
        confirmBefore: ackedAt,
      });
      assert.equal(
        (await deliveryRows(db))[0]?.confirmed_at,
        plusMs(ackedAt, CONFIRM_MS)
      );
    });
  });

  test("a confirmed session whose evidence changed is queued again, and its delivery starts over", {
    timeout: 20_000,
  }, async () => {
    await withStore(
      { seeds: seeds("changed", "unchanged"), laneSynced: true },
      async (db) => {
        await pass(db, RUN);
        await ackOutboxRows(db, ["changed", "unchanged"]);
        await check(db, RUN, CHECK_AT);
        await check(db, RUN, plusMs(CHECK_AT, CONFIRM_MS));
        await setEvidenceDigest(db, "changed", "digest-2");

        const next = await pass(db, "run-2");

        assert.equal(next.requeued, 1);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["changed"]
        );
        assert.deepEqual(await deliveryRows(db), [
          {
            session_id: "changed",
            digest: "digest-2",
            run_id: "run-2",
            acked_seen_at: null,
            confirmed_at: null,
          },
          {
            session_id: "unchanged",
            digest: "digest",
            run_id: RUN,
            acked_seen_at: CHECK_AT,
            confirmed_at: plusMs(CHECK_AT, CONFIRM_MS),
          },
        ]);
      }
    );
  });

  test("a confirmed session updated after its ack was seen is queued again though its digest still matches", {
    timeout: 20_000,
  }, async () => {
    const ackedAt = "2026-10-31T09:00:00.000Z";
    await withStore(
      {
        seeds: seeds("updated", "updated-offset-form", "untouched"),
        laneSynced: true,
      },
      async (db) => {
        await pass(db, RUN);
        await ackOutboxRows(db, [
          "updated",
          "updated-offset-form",
          "untouched",
        ]);
        await check(db, RUN, ackedAt);
        await check(db, RUN, plusMs(ackedAt, CONFIRM_MS));
        for (const [id, changedAt] of [
          ["updated", "2026-10-31T10:00:00.000Z"],
          ["updated-offset-form", "2026-10-31T04:30:00-05:00"],
        ] as const) {
          await db.run(
            "UPDATE sessions SET updated_at = $1 WHERE id = $2",
            changedAt,
            id
          );
        }

        const next = await pass(db, "run-2");

        assert.equal(next.requeued, 2);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["updated", "updated-offset-form"]
        );
        assert.deepEqual(
          (await deliveryRows(db)).map((row) => [
            row.session_id,
            row.run_id,
            row.confirmed_at,
          ]),
          [
            ["untouched", RUN, plusMs(ackedAt, CONFIRM_MS)],
            ["updated", "run-2", null],
            ["updated-offset-form", "run-2", null],
          ]
        );
      }
    );
  });

  test("a confirmed row with no acked_seen_at, or one not in canonical form, is queued again", {
    timeout: 20_000,
  }, async () => {
    await withStore(
      {
        seeds: seeds("no-ack-stamp", "offset-form-ack-stamp", "acked"),
        laneSynced: true,
      },
      async (db) => {
        for (const [id, ackedSeenAt] of [
          ["no-ack-stamp", null],
          ["offset-form-ack-stamp", "2026-11-01T13:00:00+00:00"],
          ["acked", CHECK_AT],
        ] as const) {
          await db.run(
            "INSERT INTO attribution_evidence_resend_delivery (session_id, digest, run_id, acked_seen_at, confirmed_at) VALUES ($1, 'digest', $2, $3, $4)",
            id,
            RUN,
            ackedSeenAt,
            plusMs(CHECK_AT, CONFIRM_MS)
          );
        }

        const next = await pass(db, "run-2");

        assert.equal(next.requeued, 2);
        assert.deepEqual(
          (await outboxRows(db)).map((row) => row.id),
          ["no-ack-stamp", "offset-form-ack-stamp"]
        );
      }
    );
  });

  test("a session the pass could not queue gets no record, so no check can confirm it", {
    timeout: 20_000,
  }, async () => {
    await withStore({ seeds: seeds("a"), laneSynced: false }, async (db) => {
      assert.deepEqual(await pass(db, RUN), { requeued: 0, sourceKeys: [] });

      await check(db, RUN, CHECK_AT);
      await check(db, RUN, plusMs(CHECK_AT, CONFIRM_MS));

      assert.deepEqual(await deliveryRows(db), []);
    });
  });

  test("the db host op table records a drain check with the arguments main passes", {
    timeout: 20_000,
  }, async () => {
    await withStore({ seeds: seeds("a"), laneSynced: true }, async (db) => {
      const op = createDbStoreOps({ log: () => undefined })[
        ATTRIBUTION_EVIDENCE_RESEND_DELIVERY_STORE_OP
      ];
      assert.ok(op, "the op is registered under the name main invokes");
      await pass(db, RUN);
      await ackOutboxRows(db, ["a"]);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(CHECK_AT));

      await op(db, [RUN, plusMs(CHECK_AT, -CONFIRM_MS)]);

      assert.equal((await deliveryRows(db))[0]?.acked_seen_at, CHECK_AT);
      await assert.rejects(op(db, ["", CHECK_AT]));
      await assert.rejects(op(db, [RUN, "not a timestamp"]));
    });
  });
});

describe("ISS-13922 resend trigger drain checks", () => {
  const SETTLE_MS = 100;
  const POLL_MS = 10;

  type Harness = {
    ready: boolean;
    runIds: string[];
    records: { runId: string; confirmBefore: string }[];
    recordFails: boolean;
    pendingChecks: number;
    logs: string[];
  };

  function start(h: Harness) {
    const listeners = new Set<() => void>();
    const trigger = createAttributionEvidenceResendTrigger({
      readVerdict: () => (h.ready ? true : undefined),
      attributionPolicyOn: () => true,
      ownersDerived: () => true,
      subscribeVerdict: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      subscribeOwnersDerived: () => () => undefined,
      state: { readEnqueued: () => false, markEnqueued: () => undefined },
      resend: (_windowEnd, runId) => {
        h.runIds.push(runId);
        return Promise.resolve([SOURCE_KEY]);
      },
      recordDelivered: (runId, confirmBefore) => {
        h.records.push({ runId, confirmBefore });
        return h.recordFails
          ? Promise.reject(new Error("store busy"))
          : Promise.resolve();
      },
      countPending: () => {
        h.pendingChecks += 1;
        return Promise.resolve(1);
      },
      isClosed: () => false,
      log: (message) => h.logs.push(message),
      settleMs: SETTLE_MS,
      jitterMs: () => 0,
      drainPollMs: POLL_MS,
      confirmMs: ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS,
    });
    return {
      trigger,
      emit: () => {
        for (const listener of listeners) {
          listener();
        }
      },
    };
  }

  function harness(): Harness {
    return {
      ready: true,
      runIds: [],
      records: [],
      recordFails: false,
      pendingChecks: 0,
      logs: [],
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("each drain check records the run's deliveries against a confirm period earlier", async () => {
    const h = harness();
    const { trigger } = start(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS * 2);

    assert.equal(h.runIds.length, 1);
    assert.deepEqual(h.records.at(-1), {
      runId: h.runIds[0],
      confirmBefore: plusMs(
        new Date().toISOString(),
        -ATTRIBUTION_EVIDENCE_RESEND_CONFIRM_MS
      ),
    });
    assert.equal(h.records.length, 2);
    trigger.dispose();
  });

  test("an answer that leaves on ends the run's checks without a notice, and the next run has its own id", async () => {
    const h = harness();
    const { trigger, emit } = start(h);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
    assert.equal(h.records.length, 1);

    h.ready = false;
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    assert.equal(h.records.length, 1, "no check made while it is off");

    h.ready = true;
    emit();
    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);

    assert.equal(h.runIds.length, 2);
    assert.notEqual(h.runIds[1], h.runIds[0]);
    assert.equal(h.records.at(-1)?.runId, h.runIds[1]);
    trigger.dispose();
  });

  test("a failed delivery record is logged and the drain check still counts", async () => {
    const h = harness();
    h.recordFails = true;
    const { trigger } = start(h);

    await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS * 2);

    assert.equal(h.records.length, 2, "the drain kept polling");
    assert.equal(h.pendingChecks, 2, "each check still counted the outbox");
    assert.equal(h.logs.length, 2);
    for (const log of h.logs) {
      assert.match(log, DELIVERY_RECORD_FAILED_RE);
    }
    trigger.dispose();
  });
});
