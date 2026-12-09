/**
 * @file owed-live-capture-recheck.test.ts
 * @description ISS-14772: the owed live-capture recheck's own schedule, read
 * and hand-off edges. The real-store path (a parked session leaving the live
 * window) is `iss14772-capped-evidence-resend.test.ts`.
 */
import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { DATA_REVISION_MAINTENANCE_STALE } from "../src/main/collectors/engine/data-revision.js";
import type { StaleRevisionSessionRow } from "../src/main/collectors/engine/data-revision-rebuild-stale-selection.js";
import { createOwedLiveCaptureRecheck } from "../src/main/dashboard/owed-live-capture-recheck.js";

const NOW_ISO = "2026-06-07T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const MINUTE_MS = 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * MINUTE_MS;
const HOUR_MS = 60 * MINUTE_MS;
const ONE_SECOND_MS = 1000;
/** Enough failed settles for the backoff to sit at its 6 h cap for several in a row. */
const NEVER_STAMPED_SETTLES = 10;
/** A non-terminal row last active one hour before {@link NOW_ISO}. */
const LIVE_PARKED: StaleRevisionSessionRow = {
  id: "live-parked",
  harness: "claude",
  status: SESSION_STATUS.ACTIVE,
  lastActivityAt: "2026-06-07T11:00:00.000Z",
  dataRevision: DATA_REVISION_MAINTENANCE_STALE,
};

/**
 * A terminal row parked at the sentinel that a settled rebuild can leave at
 * revision 0 (an unmatched source, a transient parse retry).
 */
const UNSTAMPED_ADMITTED: StaleRevisionSessionRow = {
  ...LIVE_PARKED,
  id: "unstamped-admitted",
  status: SESSION_STATUS.INACTIVE,
};

function recheckWith(
  read: () => Promise<StaleRevisionSessionRow[]>,
  { rerunThrows = false }: { rerunThrows?: boolean } = {}
) {
  const armed: number[] = [];
  const logs: string[] = [];
  let pending: (() => void) | null = null;
  let settle: (() => void) | null = null;
  let reruns = 0;
  let reads = 0;
  let closed = false;
  const outcome = () =>
    new Promise<void>((resolve) => {
      settle = resolve;
    });
  const instance = createOwedLiveCaptureRecheck({
    db: {
      listStaleRevisionSessions: () => {
        reads += 1;
        return read();
      },
      now: () => NOW_ISO,
    },
    rerun: () => {
      reruns += 1;
      settle?.();
      if (rerunThrows) {
        throw new Error("rerun refused");
      }
    },
    isClosed: () => closed,
    log: (message) => {
      logs.push(message);
      settle?.();
    },
    nowMs: () => NOW_MS,
    timers: {
      set: (fn, ms) => {
        pending = fn;
        armed.push(ms);
        settle?.();
        return setTimeout(() => undefined, 0);
      },
      clear: (handle) => {
        clearTimeout(handle);
        pending = null;
      },
    },
  });
  return {
    instance,
    armed,
    logs,
    reads: () => reads,
    reruns: () => reruns,
    pending: () => pending,
    close: () => {
      closed = true;
    },
    /** Starts the armed read without waiting for its outcome. */
    wake: () => {
      const fn = pending;
      if (!fn) {
        throw new Error("no recheck timer is armed");
      }
      pending = null;
      fn();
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

describe("ISS-14772 owed live-capture recheck", () => {
  test("a rebuild that left nothing parked arms no timer and reads nothing", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    assert.deepEqual(recheck.armed, []);
    assert.equal(recheck.reads(), 0);
  });

  test("wakes at the admission instant when it is sooner than the bounded wait", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS + 5 * MINUTE_MS,
    });
    assert.deepEqual(recheck.armed, [5 * MINUTE_MS]);
  });

  test("a parked row whose activity anchor cannot be read gets the 15-minute bounded re-read", async () => {
    let row: StaleRevisionSessionRow = { ...LIVE_PARKED, lastActivityAt: null };
    const recheck = recheckWith(() => Promise.resolve([row]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);

    await recheck.fire();
    assert.equal(recheck.reruns(), 0, "still non-terminal, so still refused");
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS, FIFTEEN_MINUTES_MS]);

    row = { ...row, status: SESSION_STATUS.INACTIVE };
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
  });

  test("a failed rebuild that is not re-armed reads again after the bounded wait, and reruns when a parked row is admitted", async () => {
    const recheck = recheckWith(() =>
      Promise.resolve([{ ...LIVE_PARKED, status: SESSION_STATUS.INACTIVE }])
    );
    recheck.instance.afterFailedRebuild();
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
  });

  test("without a runtime failure, an ordinary stale revision does not extend the maintenance-sentinel recheck", async () => {
    const recheck = recheckWith(() =>
      Promise.resolve([
        { ...LIVE_PARKED, status: SESSION_STATUS.INACTIVE, dataRevision: 7 },
      ])
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 0);
    assert.equal(recheck.pending(), null, "nothing owed, so no re-arm");
  });

  test("a read that fails is logged and read again after the backed-off wait", async () => {
    let failing = true;
    const recheck = recheckWith(() =>
      failing
        ? Promise.reject(new Error("db-host exited"))
        : Promise.resolve([{ ...LIVE_PARKED, status: SESSION_STATUS.INACTIVE }])
    );
    recheck.instance.afterFailedRebuild();
    await recheck.fire();
    assert.match(recheck.logs.join("\n"), READ_FAILED);
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS, 30 * MINUTE_MS]);
    failing = false;
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
  });

  test("a read that fails every time backs off on the same count as failed rebuilds", async () => {
    const recheck = recheckWith(() =>
      Promise.reject(new Error("db-host exited"))
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    for (let wake = 0; wake < 4; wake += 1) {
      await recheck.fire();
    }
    assert.equal(recheck.reads(), 4);
    recheck.instance.afterFailedRebuild();
    assert.deepEqual(recheck.armed, [
      FIFTEEN_MINUTES_MS,
      FIFTEEN_MINUTES_MS,
      30 * MINUTE_MS,
      HOUR_MS,
      2 * HOUR_MS,
      4 * HOUR_MS,
    ]);
  });

  test("a read that succeeds after failed reads still wakes at the admission instant, capped at 15 minutes", async () => {
    let failing = true;
    let row: StaleRevisionSessionRow = {
      ...LIVE_PARKED,
      lastActivityAt: new Date(
        NOW_MS - 24 * HOUR_MS + 5 * MINUTE_MS
      ).toISOString(),
    };
    const recheck = recheckWith(() =>
      failing
        ? Promise.reject(new Error("db-host exited"))
        : Promise.resolve([row])
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    await recheck.fire();
    assert.equal(
      recheck.armed.at(-1),
      30 * MINUTE_MS,
      "precondition: backed off"
    );
    failing = false;
    await recheck.fire();
    assert.equal(recheck.armed.at(-1), 5 * MINUTE_MS + 1);
    row = LIVE_PARKED;
    await recheck.fire();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a settled rebuild and cancel() each reset the count failed reads raised", async () => {
    const recheck = recheckWith(() =>
      Promise.reject(new Error("db-host exited"))
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    for (let wake = 0; wake < 3; wake += 1) {
      await recheck.fire();
    }
    assert.equal(recheck.armed.at(-1), HOUR_MS, "precondition: backed off");
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
    await recheck.fire();
    assert.equal(recheck.armed.at(-1), 30 * MINUTE_MS);
    recheck.instance.cancel();
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("cancel() clears the armed timer", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS + 5 * MINUTE_MS,
    });
    recheck.instance.cancel();
    assert.equal(recheck.pending(), null);
    assert.equal(recheck.reads(), 0);
  });

  test("an admission instant 20 hours out still wakes after the 15-minute bounded wait", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS + 20 * HOUR_MS,
    });
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);
  });

  test("an admission instant already past waits at least one second, never a tight loop", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS - MINUTE_MS,
    });
    assert.deepEqual(recheck.armed, [ONE_SECOND_MS]);
  });

  test("a rebuild that leaves nothing parked clears the timer an earlier one armed", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS + 5 * MINUTE_MS,
    });
    assert.notEqual(recheck.pending(), null, "precondition: a timer is armed");
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    assert.equal(recheck.pending(), null);
  });

  test("a rerun that throws keeps the obligation: the recheck arms exactly one 15-minute timer and reruns on the next wake", async () => {
    const recheck = recheckWith(
      () =>
        Promise.resolve([{ ...LIVE_PARKED, status: SESSION_STATUS.INACTIVE }]),
      { rerunThrows: true }
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    const armedBeforeThrow = recheck.armed.length;
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    assert.deepEqual(recheck.armed.slice(armedBeforeThrow), [
      FIFTEEN_MINUTES_MS,
    ]);
    await recheck.fire();
    assert.equal(recheck.reruns(), 2);
  });

  test("a rerun that throws every time backs off like a failed rebuild, on the same count", async () => {
    const recheck = recheckWith(
      () =>
        Promise.resolve([{ ...LIVE_PARKED, status: SESSION_STATUS.INACTIVE }]),
      { rerunThrows: true }
    );
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    for (let wake = 0; wake < 4; wake += 1) {
      await recheck.fire();
    }
    assert.equal(recheck.reruns(), 4);
    recheck.instance.afterFailedRebuild();
    assert.deepEqual(recheck.armed, [
      FIFTEEN_MINUTES_MS,
      FIFTEEN_MINUTES_MS,
      30 * MINUTE_MS,
      HOUR_MS,
      2 * HOUR_MS,
      4 * HOUR_MS,
    ]);
  });

  test("cancel() resets the backoff: the next failed rebuild waits 15 minutes", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    for (let failure = 0; failure < 7; failure += 1) {
      recheck.instance.afterFailedRebuild();
    }
    assert.equal(recheck.armed.at(-1), 6 * HOUR_MS, "precondition: backed off");
    recheck.instance.cancel();
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("failed rebuilds back off from 15 minutes, doubling up to 6 hours, and a settled rebuild resets the backoff", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    for (let failure = 0; failure < 7; failure += 1) {
      recheck.instance.afterFailedRebuild();
    }
    assert.deepEqual(recheck.armed, [
      FIFTEEN_MINUTES_MS,
      30 * MINUTE_MS,
      HOUR_MS,
      2 * HOUR_MS,
      4 * HOUR_MS,
      6 * HOUR_MS,
      6 * HOUR_MS,
    ]);
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a closed runtime arms nothing", () => {
    const recheck = recheckWith(() => Promise.resolve([LIVE_PARKED]));
    recheck.close();
    recheck.instance.afterFailedRebuild();
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: NOW_MS + MINUTE_MS,
    });
    assert.deepEqual(recheck.armed, []);
  });

  test("a settle of the recheck's own rerun that leaves an admitted row parked counts as a failure and backs off before rerunning", async () => {
    const recheck = recheckWith(() =>
      Promise.resolve([LIVE_PARKED, UNSTAMPED_ADMITTED])
    );
    const settled = {
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    };
    recheck.instance.afterRebuild(settled);
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "precondition: the admitted row reruns");
    recheck.instance.afterRebuild(settled);
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "the failed settle waits, no rerun");
    await recheck.fire();
    assert.equal(recheck.reruns(), 2);
    recheck.instance.afterRebuild(settled);
    await recheck.fire();
    assert.equal(recheck.reruns(), 2);
    assert.deepEqual(recheck.armed, [
      FIFTEEN_MINUTES_MS,
      FIFTEEN_MINUTES_MS,
      FIFTEEN_MINUTES_MS,
      FIFTEEN_MINUTES_MS,
      30 * MINUTE_MS,
    ]);
  });

  test("a settle of the recheck's own rerun that leaves its sole admitted row parked, with no row still live, stays owed and backs off", async () => {
    const recheck = recheckWith(() => Promise.resolve([UNSTAMPED_ADMITTED]));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "precondition: the admitted row reruns");
    const nothingLive = {
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    };
    recheck.instance.afterRebuild(nothingLive);
    assert.notEqual(recheck.pending(), null, "the rerun's settle stays owed");
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "the failed settle waits, no rerun");
    await recheck.fire();
    assert.equal(recheck.reruns(), 2);
    for (let settle = 0; settle < NEVER_STAMPED_SETTLES; settle += 1) {
      recheck.instance.afterRebuild(nothingLive);
      await recheck.fire();
      await recheck.fire();
    }
    assert.equal(recheck.reruns(), NEVER_STAMPED_SETTLES + 2);
    const settleWaits = recheck.armed.filter((_, index) => index % 2 === 1);
    const failureWaits = recheck.armed.filter(
      (_, index) => index > 0 && index % 2 === 0
    );
    assert.deepEqual(
      settleWaits,
      Array.from(
        { length: NEVER_STAMPED_SETTLES + 1 },
        () => FIFTEEN_MINUTES_MS
      )
    );
    assert.deepEqual(failureWaits, [
      FIFTEEN_MINUTES_MS,
      30 * MINUTE_MS,
      HOUR_MS,
      2 * HOUR_MS,
      4 * HOUR_MS,
      ...Array.from(
        { length: NEVER_STAMPED_SETTLES + 1 - 5 },
        () => 6 * HOUR_MS
      ),
    ]);
    assert.equal(
      recheck.logs.length,
      recheck.reruns() + failureWaits.length,
      "one line per rerun and one per failed settle, none per read"
    );
  });

  test("a settle of the recheck's own rerun that stamped its sole admitted row, with no row still live, reads once and stops", async () => {
    let rows: StaleRevisionSessionRow[] = [UNSTAMPED_ADMITTED];
    const recheck = recheckWith(() => Promise.resolve(rows));
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "precondition: the admitted row reruns");
    rows = [];
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    const readsBefore = recheck.reads();
    await recheck.fire();
    assert.equal(recheck.reads(), readsBefore + 1);
    assert.equal(recheck.reruns(), 1);
    assert.equal(recheck.pending(), null);
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a settle of the recheck's own rerun that stamped the admitted row resets the backoff", async () => {
    let rows: StaleRevisionSessionRow[] = [LIVE_PARKED, UNSTAMPED_ADMITTED];
    const recheck = recheckWith(() => Promise.resolve(rows));
    for (let failure = 0; failure < 3; failure += 1) {
      recheck.instance.afterFailedRebuild();
    }
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "precondition: the admitted row reruns");
    rows = [LIVE_PARKED];
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a settle that stamped the rerun's own sessions reruns at once for a session admitted only since, with the count reset", async () => {
    const newlyAdmitted: StaleRevisionSessionRow = {
      ...UNSTAMPED_ADMITTED,
      id: "newly-admitted",
    };
    let rows: StaleRevisionSessionRow[] = [LIVE_PARKED, UNSTAMPED_ADMITTED];
    const recheck = recheckWith(() => Promise.resolve(rows));
    for (let failure = 0; failure < 3; failure += 1) {
      recheck.instance.afterFailedRebuild();
    }
    await recheck.fire();
    assert.equal(recheck.reruns(), 1, "precondition: the admitted row reruns");
    rows = [LIVE_PARKED, newlyAdmitted];
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });

    await recheck.fire();

    assert.equal(recheck.reruns(), 2, "the new session reruns at once");
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a read that fails after cancel() arms nothing and leaves the reset count alone", async () => {
    const read = deferredRead();
    const recheck = recheckWith(read.promise);
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    recheck.wake();
    assert.equal(recheck.reads(), 1, "precondition: the read is in flight");
    recheck.instance.cancel();
    await read.rejectAndDrain(new Error("db-host exited"));
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);
    assert.doesNotMatch(recheck.logs.join("\n"), READ_FAILED);
    recheck.instance.afterFailedRebuild();
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
  });

  test("a read that fails after the runtime closed arms nothing", async () => {
    const read = deferredRead();
    const recheck = recheckWith(read.promise);
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    recheck.wake();
    assert.equal(recheck.reads(), 1, "precondition: the read is in flight");
    recheck.close();
    await read.rejectAndDrain(new Error("db-host exited"));
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);
    assert.doesNotMatch(recheck.logs.join("\n"), READ_FAILED);
  });

  test("a read that answers after cancel() reruns nothing and arms nothing", async () => {
    const read = deferredRead();
    const recheck = recheckWith(read.promise);
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 1,
      nextLiveCaptureAdmissionAtMs: null,
    });
    recheck.wake();
    assert.equal(recheck.reads(), 1, "precondition: the read is in flight");
    recheck.instance.cancel();
    await read.resolveAndDrain([UNSTAMPED_ADMITTED]);
    assert.equal(recheck.reruns(), 0);
    assert.deepEqual(recheck.armed, [FIFTEEN_MINUTES_MS]);
    assert.equal(recheck.pending(), null);
  });
});

/**
 * A read the test settles by hand. Each settle resolves after a macrotask, so
 * the recheck's handler has run by then.
 */
function deferredRead() {
  let resolve: (rows: StaleRevisionSessionRow[]) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const pendingRead = new Promise<StaleRevisionSessionRow[]>((answer, fail) => {
    resolve = answer;
    reject = fail;
  });
  const drain = () => new Promise<void>((done) => setImmediate(done));
  return {
    promise: () => pendingRead,
    resolveAndDrain: async (rows: StaleRevisionSessionRow[]) => {
      resolve(rows);
      await drain();
    },
    rejectAndDrain: async (error: Error) => {
      reject(error);
      await drain();
    },
  };
}

const READ_FAILED = /owed live-capture recheck: read failed \(db-host exited\)/;

describe("ISS-14810 admitted rebuild failures", () => {
  test("a rejected rebuild retries an ordinary nonzero stale revision", async () => {
    const recheck = recheckWith(() =>
      Promise.resolve([{ ...UNSTAMPED_ADMITTED, dataRevision: 114 }])
    );
    recheck.instance.afterFailedRebuild();
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    recheck.instance.cancel();
  });

  test("an ordinary stale runtime retry still waits for live-capture admission", async () => {
    let rows: StaleRevisionSessionRow[] = [
      { ...LIVE_PARKED, dataRevision: 114 },
    ];
    const recheck = recheckWith(() => Promise.resolve(rows));
    recheck.instance.afterRebuild({
      errors: 1,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 0);
    assert.notEqual(recheck.pending(), null);
    rows = [{ ...UNSTAMPED_ADMITTED, dataRevision: 114 }];
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    recheck.instance.cancel();
  });

  test("runtime failures retain the retry obligation for an ordinary nonzero stale revision", async () => {
    let rows = [{ ...UNSTAMPED_ADMITTED, dataRevision: 114 }];
    const recheck = recheckWith(() => Promise.resolve(rows));
    recheck.instance.afterRebuild({
      errors: 1,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    assert.equal(recheck.armed.at(-1), 2 * FIFTEEN_MINUTES_MS);
    rows = [];
    await recheck.fire();
    assert.equal(recheck.pending(), null);
  });

  test("runtime errors with no live rows retry on the shared capped backoff", async () => {
    const recheck = recheckWith(() => Promise.resolve([UNSTAMPED_ADMITTED]));
    const failed = {
      errors: 1,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    };
    for (let index = 0; index < 10; index += 1) {
      recheck.instance.afterRebuild(failed);
      assert.equal(
        recheck.armed.at(-1),
        Math.min(FIFTEEN_MINUTES_MS * 2 ** index, 6 * HOUR_MS)
      );
      await recheck.fire();
      assert.equal(recheck.reruns(), index + 1);
    }
    recheck.instance.cancel();
  });

  test("a parse error alone schedules no retry, including after this recheck's own rerun", async () => {
    const recheck = recheckWith(() => Promise.resolve([UNSTAMPED_ADMITTED]));
    const parseFailed = {
      errors: 0,
      parseErrors: 1,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    };
    recheck.instance.afterRebuild(parseFailed);
    assert.equal(recheck.pending(), null);
    recheck.instance.afterFailedRebuild();
    await recheck.fire();
    assert.equal(recheck.reruns(), 1);
    recheck.instance.afterRebuild(parseFailed);
    assert.equal(recheck.pending(), null);
  });

  test("a successful retry ends the failure backoff", async () => {
    let rows = [UNSTAMPED_ADMITTED];
    const recheck = recheckWith(() => Promise.resolve(rows));
    recheck.instance.afterRebuild({
      errors: 1,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    rows = [];
    recheck.instance.afterRebuild({
      errors: 0,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    await recheck.fire();
    assert.equal(recheck.pending(), null);
    recheck.instance.afterRebuild({
      errors: 1,
      parseErrors: 0,
      owedLiveCapture: 0,
      nextLiveCaptureAdmissionAtMs: null,
    });
    assert.equal(recheck.armed.at(-1), FIFTEEN_MINUTES_MS);
    recheck.instance.cancel();
  });
});
