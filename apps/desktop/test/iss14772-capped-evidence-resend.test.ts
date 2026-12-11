/**
 * @file iss14772-capped-evidence-resend.test.ts
 * @description ISS-14772: a session whose operation evidence desktop-v0.17.960
 * stored capped at one page (claims kept, `claimsDroppedByCap` above 0) must
 * re-send every evidence page once this build re-derives its claims, with no
 * new session activity. Harness: `helpers/capped-evidence-harness.ts`.
 */
import "./support/attribution-parse-policy.js";
import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test, vi } from "vitest";
import type { DataRevisionRebuildSummary } from "../src/main/collectors/engine/data-revision-rebuild-summary.js";
import { createOwedLiveCaptureRecheck } from "../src/main/dashboard/owed-live-capture-recheck.js";
import { settleSelfContinuedDrain } from "./agent-session-sync-service-fixtures.js";
import {
  allClaimKeys,
  type CappedEvidenceHarness,
  deliveredClaimKeys,
  fullSession,
  REDERIVE_CLOCK,
  SESSION_ID,
  WRITES,
  withCappedSessionInCloud,
} from "./helpers/capped-evidence-harness.js";

const SETTLE_TIMEOUT_MS = 10_000;

describe("ISS-14772 a capped session re-sends every evidence page after its claims are re-derived", () => {
  test("PLN-2317 AC-2 (ii) a live-import re-derive after the replay marker is set re-sends every page", async () => {
    await withCappedSessionInCloud(async (harness) => {
      const service = harness.startService();
      try {
        await settleSelfContinuedDrain(service);
        assert.ok(
          await harness.replayMarkerSet(),
          "precondition: the replay pass already ran for this owner"
        );
        harness.sent.length = 0;

        harness.setClock(REDERIVE_CLOCK);
        await harness.db.importer.importSession(fullSession(), "claude");
        assert.equal(await harness.storedClaimCount(), WRITES);

        await vi.waitFor(
          async () => {
            service.refresh();
            await service.whenSessionSyncSettled();
            assert.deepEqual(deliveredClaimKeys(harness.sent), allClaimKeys());
          },
          { timeout: SETTLE_TIMEOUT_MS }
        );
      } finally {
        service.stop();
      }
    });
  });

  test("PLN-2317 AC-2 (i) a re-derive before the first replay pass re-sends every page on the next boot", async () => {
    await withCappedSessionInCloud(async (harness) => {
      // The upgraded build has never run the replay for this owner.
      await harness.db.run(
        "UPDATE sync_state SET operation_evidence_replay_owner = NULL"
      );
      harness.setClock(REDERIVE_CLOCK);
      await harness.db.importer.importSession(fullSession(), "claude");
      assert.equal(await harness.storedClaimCount(), WRITES);

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-1 the boot rebuild of a terminal parked session re-sends every page", async () => {
    await withCappedSessionInCloud(async (harness) => {
      await harness.db.run(
        "UPDATE sessions SET status = $1 WHERE id = $2",
        SESSION_STATUS.INACTIVE,
        SESSION_ID
      );
      await harness.upgradeBoot();
      assert.equal(await harness.storedClaimCount(), WRITES);

      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });

  test("PLN-2317 AC-1 a parked session still live at the upgrade re-sends every page once it leaves the live window, with no new activity", async () => {
    await withCappedSessionInCloud(async (harness) => {
      // Non-terminal and recently active at the upgrade boot: the shape of a
      // session the user left open and has not touched since.
      await harness.db.run(
        "UPDATE sessions SET status = $1 WHERE id = $2",
        SESSION_STATUS.ACTIVE,
        SESSION_ID
      );
      const upgrade = await harness.upgradeBoot();
      // The rebuild leaves a live capture alone (no race with live writes)
      // and reports it as owed, with the instant it leaves the live window.
      const lastActivityMs = await lastActivityAtMs(harness);
      const leavesLiveWindowMs = lastActivityMs + DAY_MS + 1;
      assert.equal(upgrade.skippedActive, 1);
      assert.equal(upgrade.owedLiveCapture, 1);
      assert.equal(upgrade.nextLiveCaptureAdmissionAtMs, leavesLiveWindowMs);

      const recheck = owedRecheckOn(harness, REDERIVE_CLOCK);
      recheck.instance.afterRebuild(upgrade);
      // First wake: the bounded wait, well before the window closes. Still
      // live, so nothing reruns and the recheck arms again.
      assert.equal(recheck.armedDelays.at(-1), FIFTEEN_MINUTES_MS);
      await recheck.fire();
      assert.equal(recheck.reruns(), 0);
      assert.equal(recheck.timersArmed(), 2);

      // Past the window: the same admission rule now admits it, the chain
      // reruns, and every page reaches the cloud.
      recheck.setNow(new Date(leavesLiveWindowMs).toISOString());
      await recheck.fire();
      assert.equal(recheck.reruns(), 1);
      const rerun = await recheck.lastRerun();
      assert.equal(rerun.owedLiveCapture, 0);
      assert.equal(await harness.storedClaimCount(), WRITES);
      assert.deepEqual(
        deliveredClaimKeys(await harness.bootAndSettle()),
        allClaimKeys()
      );
    });
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

async function lastActivityAtMs(
  harness: CappedEvidenceHarness
): Promise<number> {
  const [row] = await harness.db.prisma.client.$queryRawUnsafe<
    { lastActivityAt: string }[]
  >(
    "SELECT last_activity_at AS lastActivityAt FROM sessions WHERE id = $1",
    SESSION_ID
  );
  if (!row) {
    throw new Error("precondition: the capped session row exists");
  }
  return Date.parse(row.lastActivityAt);
}

/**
 * The production recheck on the harness's real store, with its timer pair and
 * wall clock injected. Its rerun runs the post-boot rebuild, as the queued
 * maintenance rerun does. Each wake ends in exactly one of a rerun or a re-arm,
 * which is the completion signal `fire()` waits on.
 */
function owedRecheckOn(harness: CappedEvidenceHarness, startIso: string) {
  let nowIso = startIso;
  let pending: (() => void) | null = null;
  let settle: (() => void) | null = null;
  const armedDelays: number[] = [];
  const rerunResults: Promise<DataRevisionRebuildSummary>[] = [];
  const outcome = () =>
    new Promise<void>((resolve) => {
      settle = resolve;
    });
  const instance = createOwedLiveCaptureRecheck({
    db: harness.db,
    rerun: () => {
      rerunResults.push(harness.rederive());
      settle?.();
    },
    isClosed: () => false,
    log: () => {},
    nowMs: () => Date.parse(nowIso),
    timers: {
      set: (fn, ms) => {
        pending = fn;
        armedDelays.push(ms);
        settle?.();
        return setTimeout(() => {}, 0);
      },
      clear: (handle) => {
        clearTimeout(handle);
        pending = null;
      },
    },
  });
  return {
    instance,
    armedDelays,
    timersArmed: () => armedDelays.length,
    reruns: () => rerunResults.length,
    lastRerun: async () => {
      const last = rerunResults.at(-1);
      if (!last) {
        throw new Error("no rerun ran");
      }
      return await last;
    },
    setNow: (iso: string) => {
      nowIso = iso;
      harness.setClock(iso);
    },
    fire: async () => {
      const fn = pending;
      if (!fn) {
        throw new Error("no recheck timer is armed");
      }
      pending = null;
      const done = outcome();
      fn();
      await done;
    },
  };
}
