import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { AgentSessionSyncClass } from "../src/main/agent-sync/agent-session-sync-contract.js";
import {
  buildAgentSessionSyncSourceKey,
  splitAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  DATA_REVISION_ATTRIBUTION,
  DATA_REVISION_BASE,
} from "../src/main/collectors/engine/data-revision.js";
import {
  countPendingAttributionEvidenceResend,
  recordAttributionEvidenceResendDelivery,
  resendAttributionEvidenceWindow,
} from "../src/main/database/attribution-evidence-resend.js";
import {
  ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP,
  ATTRIBUTION_EVIDENCE_RESEND_STORE_OP,
} from "../src/main/database/attribution-evidence-resend-contract.js";
import { createDbStoreOps } from "../src/main/database/db-host/db-store-ops.js";
import { buildParkedOutboxKey } from "../src/main/database/outbox-environment-partition.js";
import { createAttributionEvidenceResendTrigger } from "../src/main/parse-policy/attribution-evidence-resend-trigger.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  clockAt,
  type Db,
  outboxRows,
  PASS_NOW,
  type Seed,
  SOURCE_KEY,
  seedOutboxRow,
  withStore,
} from "./support/attribution-evidence-resend-store.js";

const WINDOW_END = "2026-11-01T12:01:00.000Z";
const RUN_ID = "run-iss13483";

const IN_WINDOW = "2026-10-30T18:00:00.000Z";
const CHANGED_BEFORE_FLAG_OFF = "2026-10-29T09:00:00.000Z";
const AFTER_WINDOW = "2026-11-01T12:05:00.000Z";

const IN_WINDOW_SEED: Seed = {
  id: "in-window",
  dataRevision: DATA_REVISION_ATTRIBUTION,
  updatedAt: IN_WINDOW,
  withEvidence: true,
};

async function updatedAt(db: Db, id: string): Promise<string | null> {
  const rows = await db.prisma.read((reader) =>
    reader.$queryRawUnsafe<{ updated_at: string | null }[]>(
      "SELECT updated_at FROM sessions WHERE id = $1",
      id
    )
  );
  return rows[0]?.updated_at ?? null;
}

function pendingBackfill(id: string) {
  return {
    id,
    key: SOURCE_KEY,
    status: OutboxStatus.Pending,
    syncClass: AgentSessionSyncClass.Backfill,
  };
}

describe("ISS-13483 attribution evidence resend pass", () => {
  test("queues every attribution-revision session with evidence up to the window end, without moving updated_at", async () => {
    const seeds: Seed[] = [
      IN_WINDOW_SEED,
      {
        id: "changed-before-flag-off",
        dataRevision: DATA_REVISION_ATTRIBUTION,
        updatedAt: CHANGED_BEFORE_FLAG_OFF,
        withEvidence: true,
      },
      {
        id: "after-window",
        dataRevision: DATA_REVISION_ATTRIBUTION,
        updatedAt: AFTER_WINDOW,
        withEvidence: true,
      },
      {
        id: "base-revision",
        dataRevision: DATA_REVISION_BASE,
        updatedAt: IN_WINDOW,
        withEvidence: true,
      },
      {
        id: "no-evidence",
        dataRevision: DATA_REVISION_ATTRIBUTION,
        updatedAt: IN_WINDOW,
        withEvidence: false,
      },
    ];
    await withStore({ seeds, laneSynced: true }, async (db) => {
      const result = await resendAttributionEvidenceWindow(db.prisma, {
        windowEnd: WINDOW_END,
        runId: RUN_ID,
        log: () => undefined,
        now: clockAt(PASS_NOW),
      });

      assert.deepEqual(result, { requeued: 2, sourceKeys: [SOURCE_KEY] });
      assert.deepEqual(await outboxRows(db), [
        pendingBackfill("changed-before-flag-off"),
        pendingBackfill("in-window"),
      ]);
      for (const seed of seeds) {
        assert.equal(
          await updatedAt(db, seed.id),
          seed.updatedAt,
          `${seed.id} keeps its updated_at`
        );
      }
    });
  });

  test("queues every candidate across chunks", async () => {
    const seeds: Seed[] = ["s-0", "s-1", "s-2"].map((id) => ({
      ...IN_WINDOW_SEED,
      id,
    }));
    await withStore({ seeds, laneSynced: true }, async (db) => {
      const result = await resendAttributionEvidenceWindow(db.prisma, {
        windowEnd: WINDOW_END,
        runId: RUN_ID,
        log: () => undefined,
        now: clockAt(PASS_NOW),
        chunkSize: 2,
      });

      assert.deepEqual(result, { requeued: 3, sourceKeys: [SOURCE_KEY] });
      assert.deepEqual(await outboxRows(db), [
        pendingBackfill("s-0"),
        pendingBackfill("s-1"),
        pendingBackfill("s-2"),
      ]);
    });
  });

  test("rejects and queues nothing before the window end has passed", async () => {
    await withStore(
      { seeds: [IN_WINDOW_SEED], laneSynced: true },
      async (db) => {
        await assert.rejects(
          resendAttributionEvidenceWindow(db.prisma, {
            windowEnd: WINDOW_END,
            runId: RUN_ID,
            log: () => undefined,
            now: clockAt("2026-11-01T12:00:59.999Z"),
          })
        );
        assert.deepEqual(await outboxRows(db), []);
      }
    );
  });

  test("rejects when a chunk fails, after queuing the chunks that did not", async () => {
    const seeds: Seed[] = ["s-0", "s-1", "s-2"].map((id) => ({
      ...IN_WINDOW_SEED,
      id,
    }));
    await withStore({ seeds, laneSynced: true }, async (db) => {
      let writes = 0;
      const flaky = {
        ...db.prisma,
        write: ((...args: Parameters<typeof db.prisma.write>) => {
          writes += 1;
          return writes === 1
            ? Promise.reject(new Error("store busy"))
            : db.prisma.write(...args);
        }) as typeof db.prisma.write,
      };

      await assert.rejects(
        resendAttributionEvidenceWindow(flaky, {
          windowEnd: WINDOW_END,
          runId: RUN_ID,
          log: () => undefined,
          now: clockAt(PASS_NOW),
          chunkSize: 2,
        })
      );
      assert.deepEqual(await outboxRows(db), [pendingBackfill("s-2")]);
    });
  });

  test("queues nothing when the session lane has never synced, since its first walk sends every row", async () => {
    await withStore(
      { seeds: [IN_WINDOW_SEED], laneSynced: false },
      async (db) => {
        const result = await resendAttributionEvidenceWindow(db.prisma, {
          windowEnd: WINDOW_END,
          runId: RUN_ID,
          log: () => undefined,
          now: clockAt(PASS_NOW),
        });

        assert.deepEqual(result, { requeued: 0, sourceKeys: [] });
        assert.deepEqual(await outboxRows(db), []);
      }
    );
  });
});

describe("ISS-13483 attribution evidence resend store op", () => {
  test("the db host op table runs the pass with the window end it is handed", async () => {
    await withStore(
      {
        seeds: [{ ...IN_WINDOW_SEED, updatedAt: "2026-10-30T19:00:00.000Z" }],
        laneSynced: true,
      },
      async (db) => {
        const op = createDbStoreOps({ log: () => undefined })[
          ATTRIBUTION_EVIDENCE_RESEND_STORE_OP
        ];
        assert.ok(op, "the op is registered under the name main invokes");

        const result = await op(db, ["2026-10-30T20:01:00.000Z", RUN_ID]);

        assert.deepEqual(result, { requeued: 1, sourceKeys: [SOURCE_KEY] });
        assert.deepEqual(await outboxRows(db), [pendingBackfill("in-window")]);
        await assert.rejects(op(db, ["not a timestamp", RUN_ID]));
        await assert.rejects(op(db, ["2026-10-30T20:01:00.000Z"]));
      }
    );
  });
});

describe("ISS-13483 attribution evidence resend drain count", () => {
  test("counts only the window's sessions still pending in the outbox", async () => {
    const cohort = ["pending-a", "pending-b", "withheld", "dead", "acked"];
    const seeds: Seed[] = [
      ...cohort.map((id) => ({ ...IN_WINDOW_SEED, id })),
      { ...IN_WINDOW_SEED, id: "changed-later", updatedAt: AFTER_WINDOW },
    ];
    await withStore({ seeds, laneSynced: true }, async (db) => {
      await seedOutboxRow(db, {
        id: "pending-a",
        status: OutboxStatus.Pending,
      });
      await seedOutboxRow(db, {
        id: "pending-b",
        status: OutboxStatus.Pending,
      });
      await seedOutboxRow(db, {
        id: "withheld",
        status: OutboxStatus.Withheld,
      });
      await seedOutboxRow(db, {
        id: "dead",
        status: OutboxStatus.DeadLettered,
      });
      await seedOutboxRow(db, {
        id: "changed-later",
        status: OutboxStatus.Pending,
      });

      assert.deepEqual(
        await countPendingAttributionEvidenceResend(db.prisma, {
          windowEnd: WINDOW_END,
          sourceKeys: [SOURCE_KEY],
        }),
        { pending: 2 }
      );

      const op = createDbStoreOps({ log: () => undefined })[
        ATTRIBUTION_EVIDENCE_RESEND_PENDING_STORE_OP
      ];
      assert.ok(op, "the op is registered under the name main invokes");
      assert.deepEqual(await op(db, [WINDOW_END, [SOURCE_KEY]]), {
        pending: 2,
      });
      await assert.rejects(op(db, ["not a timestamp", [SOURCE_KEY]]));
    });
  });

  test("ignores rows the pass did not write: parked for another owner, or under another key", async () => {
    const cohort = ["mine", "parked", "other-key"];
    await withStore(
      {
        seeds: cohort.map((id) => ({ ...IN_WINDOW_SEED, id })),
        laneSynced: true,
      },
      async (db) => {
        await seedOutboxRow(db, { id: "mine", status: OutboxStatus.Pending });
        await seedOutboxRow(db, {
          id: "parked",
          status: OutboxStatus.Pending,
          sourceKey: buildParkedOutboxKey(
            splitAgentSessionSyncSourceKey(SOURCE_KEY)?.lanePrefix ?? "",
            "org-other"
          ),
        });
        await seedOutboxRow(db, {
          id: "other-key",
          status: OutboxStatus.Pending,
          sourceKey: buildAgentSessionSyncSourceKey("target-retired"),
        });

        assert.deepEqual(
          await countPendingAttributionEvidenceResend(db.prisma, {
            windowEnd: WINDOW_END,
            sourceKeys: [SOURCE_KEY],
          }),
          { pending: 1 }
        );
        assert.deepEqual(
          await countPendingAttributionEvidenceResend(db.prisma, {
            windowEnd: WINDOW_END,
            sourceKeys: [],
          }),
          { pending: 0 },
          "a pass that wrote nothing has nothing to wait for"
        );
      }
    );
  });
});

describe("ISS-13483 attribution evidence resend drain, end to end", () => {
  test("records the resend once its own rows are acked, while rows parked for another owner or under another key stay pending", {
    timeout: 20_000,
  }, async () => {
    const parkedKey = buildParkedOutboxKey(
      splitAgentSessionSyncSourceKey(SOURCE_KEY)?.lanePrefix ?? "",
      "org-other"
    );
    const otherKey = buildAgentSessionSyncSourceKey("target-retired");
    const cohort = ["mine", "parked", "other-key"];
    await withStore(
      {
        seeds: cohort.map((id) => ({ ...IN_WINDOW_SEED, id })),
        laneSynced: true,
      },
      async (db) => {
        await seedOutboxRow(db, {
          id: "parked",
          status: OutboxStatus.Pending,
          sourceKey: parkedKey,
        });
        await seedOutboxRow(db, {
          id: "other-key",
          status: OutboxStatus.Pending,
          sourceKey: otherKey,
        });
        let checks = 0;
        let enqueued = false;
        let settle: (recorded: boolean) => void = () => undefined;
        const outcome = new Promise<boolean>((resolve) => {
          settle = resolve;
        });
        const trigger = createAttributionEvidenceResendTrigger({
          readVerdict: () => true,
          attributionPolicyOn: () => true,
          ownersDerived: () => true,
          subscribeVerdict: () => () => undefined,
          subscribeOwnersDerived: () => () => undefined,
          state: {
            readEnqueued: () => enqueued,
            markEnqueued: () => {
              enqueued = true;
              settle(true);
            },
          },
          resend: async (windowEnd, runId) => {
            const result = await resendAttributionEvidenceWindow(db.prisma, {
              windowEnd,
              runId,
              log: () => undefined,
            });
            for (const key of result.sourceKeys) {
              await db.run(
                "DELETE FROM agent_session_sync_outbox WHERE source_key = $1",
                key
              );
            }
            return result.sourceKeys;
          },
          recordDelivered: (runId, confirmBefore) =>
            recordAttributionEvidenceResendDelivery(db.prisma, {
              runId,
              confirmBefore,
            }),
          countPending: async (windowEnd, sourceKeys) => {
            checks += 1;
            if (checks > 20) {
              settle(false);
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
          confirmMs: 1,
          now: () => new Date(Date.now() - 3_600_000),
        });
        try {
          assert.equal(await outcome, true, "the resend is recorded");
        } finally {
          trigger.dispose();
        }
        assert.deepEqual(
          (await outboxRows(db)).map((row) => [row.id, row.key]),
          [
            ["other-key", otherKey],
            ["parked", parkedKey],
          ]
        );
      }
    );
  });
});
