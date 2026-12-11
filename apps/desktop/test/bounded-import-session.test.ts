import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "vitest";
import {
  IMPORT_TIMEOUT_DURABLE_SETTLE_GRACE_MS,
  importSessionBounded,
  UNDISPATCHED_REARM_REVALIDATE_MS,
} from "../src/main/collectors/engine/bounded-import-session.js";
import type {
  Importer,
  ImportResult,
} from "../src/main/dashboard/agent-dashboard-db-types.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
} from "../src/main/database/write-queue.js";
import { deferred } from "./deferred.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const TIMEOUT_MS = 1000;
const HARNESS = "claude";
const SOURCE = "/tmp/source.jsonl";
const EXCEEDED_LOG_PATTERN = /exceeded 1000ms/;
const UNMARKED_LOG_PATTERN = /left unmarked/;
const DB_LOCKED_PATTERN = /db locked/;
const REARM_LOG_PATTERN = /without its write dispatching/;
const LONG_TIMEOUT_MS = 20_000;

function rearmSliceMs(timeoutMs: number): number {
  return Math.min(UNDISPATCHED_REARM_REVALIDATE_MS, timeoutMs);
}
const SYNC_DB_FAILURE_PATTERN = /sync db failure/;

function importerFrom(importSession: Importer["importSession"]): Importer {
  return { importSession };
}

async function expireDurableSettleGrace(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  nodeTestTimers.tick(IMPORT_TIMEOUT_DURABLE_SETTLE_GRACE_MS);
}

function importerWithCancel(
  importSession: Importer["importSession"],
  cancelInFlightWrite: NonNullable<Importer["cancelInFlightWrite"]>
): Importer {
  return { importSession, cancelInFlightWrite };
}

beforeEach(() => {
  nodeTestTimers.enable(["setTimeout"]);
});

afterEach(() => {
  nodeTestTimers.reset();
});

test("ISS-4410: passes a settled importSession result straight through", async () => {
  const session = makeSession({ sessionId: "s1" });
  const expected: ImportResult = { skipped: true, reactivated: false };
  const logs: string[] = [];
  const result = await importSessionBounded(
    importerFrom(() => expected),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  assert.deepEqual(result, expected);
  assert.equal(logs.length, 0, "a clean import logs nothing");
});

test("ISS-4410: a wedged write resolves to a synthetic failed result after the bound", async () => {
  const session = makeSession({ sessionId: "wedged" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    importerFrom(() => wedged.promise),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await expireDurableSettleGrace();
  const result = await pending;
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(logs.length, 1);
  assert.match(logs[0], EXCEEDED_LOG_PATTERN);
  wedged.resolve({ skipped: false, reactivated: false });
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
});

test("ISS-4572: a wedged write is EVICTED on timeout (cancelInFlightWrite fires once)", async () => {
  const session = makeSession({ sessionId: "wedged-evict" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  const evictions: Array<{ sessionId: string; reason: Error | undefined }> = [];
  const pending = importSessionBounded(
    importerWithCancel(
      () => wedged.promise,
      (sessionId, reason) => {
        evictions.push({ sessionId, reason });
        return WriteQueueCancelOutcome.Running;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  const result = await pending;
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(
    evictions.length,
    1,
    "the wedged write was evicted exactly once"
  );
  assert.equal(
    evictions[0]?.sessionId,
    "wedged-evict",
    "eviction targets the timed-out session by id"
  );
  assert.ok(
    evictions[0]?.reason instanceof Error,
    "eviction carries an explanatory reason"
  );
  wedged.resolve({ skipped: false, reactivated: false });
  await pending;
  assert.equal(evictions.length, 1, "no second eviction on the late settle");
});

test("ISS-4572: a write that settles within the bound is NOT evicted", async () => {
  const session = makeSession({ sessionId: "fast-no-evict" });
  const settled = deferred<ImportResult>();
  let evictions = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => settled.promise,
      () => {
        evictions += 1;
        return WriteQueueCancelOutcome.Running;
      }
    ),
    () => {},
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  settled.resolve({ skipped: false, reactivated: true });
  await pending;
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(evictions, 0, "a clean write is never evicted");
});

test("ISS-4572 (stage review): a PROXY eviction that rejects async is swallowed, not surfaced as an unhandled rejection", async () => {
  const session = makeSession({ sessionId: "proxy-evict-reject" });
  const wedged = deferred<ImportResult>();
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const pending = importSessionBounded(
      importerWithCancel(
        () => wedged.promise,
        () => Promise.reject(new Error("db host invoke failed (exit code 5)"))
      ),
      () => {},
      session,
      HARNESS,
      SOURCE,
      TIMEOUT_MS
    );
    nodeTestTimers.tick(TIMEOUT_MS);
    const result = await pending;
    assert.deepEqual(result, {
      skipped: false,
      reactivated: false,
      failed: true,
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(
      unhandled.length,
      0,
      "the async proxy-eviction rejection was swallowed, not surfaced"
    );
    wedged.resolve({ skipped: false, reactivated: false });
    await pending;
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("ISS-7257: a write that COMMITS as the bound trips reports its real durable result and charges no attempt", async () => {
  const session = makeSession({ sessionId: "committed-late" });
  const write = deferred<ImportResult>();
  const durable: ImportResult = { skipped: false, reactivated: false };
  const logs: string[] = [];
  let charges = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => write.promise,
      () => {
        write.resolve(durable);
        return WriteQueueCancelOutcome.None;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      charges += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(
    await pending,
    durable,
    "the importer's own durable result is reported, not a synthetic failure"
  );
  assert.equal(charges, 0, "a durably committed import is not charged");
  assert.equal(
    logs.filter((m) => UNMARKED_LOG_PATTERN.test(m)).length,
    0,
    `no line claims the source was left unmarked: ${JSON.stringify(logs)}`
  );
});

test("ISS-7257: an INCOMPLETE late settle is still charged — a half-committed session must stay unmarked", async () => {
  const session = makeSession({ sessionId: "half-committed" });
  const write = deferred<ImportResult>();
  const logs: string[] = [];
  let charges = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => write.promise,
      () => {
        write.resolve({ skipped: false, reactivated: false, incomplete: true });
        return WriteQueueCancelOutcome.None;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      charges += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(charges, 1, "a partial commit still spends the retry budget");
  assert.equal(logs.length, 1);
  assert.match(logs[0], UNMARKED_LOG_PATTERN);
});

test("ISS-7257: a LOST eviction answer is not proof the write survived — a clean late settle is still charged", async () => {
  const session = makeSession({ sessionId: "eviction-answer-lost" });
  const write = deferred<ImportResult>();
  const logs: string[] = [];
  let charges = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => write.promise,
      () => {
        write.resolve({ skipped: false, reactivated: false });
        return Promise.reject(new Error("db host invoke failed (exit code 5)"));
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      charges += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(
    charges,
    1,
    "no eviction evidence means no durable-commit claim"
  );
  assert.equal(logs.length, 1);
  assert.match(logs[0], UNMARKED_LOG_PATTERN);
});

test("ISS-7257: a late settle that reports FAILED is still charged — only a durable write is promoted", async () => {
  const session = makeSession({ sessionId: "failed-late" });
  const write = deferred<ImportResult>();
  const logs: string[] = [];
  let charges = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => write.promise,
      () => {
        write.resolve({ skipped: true, reactivated: false, failed: true });
        return WriteQueueCancelOutcome.None;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      charges += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(charges, 1, "a late failure is not a durable commit");
  assert.equal(logs.length, 1);
  assert.match(logs[0], UNMARKED_LOG_PATTERN);
});

test("ISS-7257: a write the bound EVICTED is never treated as committed, whatever it resolves afterwards", async () => {
  const session = makeSession({ sessionId: "evicted-then-resolves" });
  const write = deferred<ImportResult>();
  const logs: string[] = [];
  let charges = 0;
  const pending = importSessionBounded(
    importerWithCancel(
      () => write.promise,
      () => {
        write.resolve({ skipped: false, reactivated: false });
        return WriteQueueCancelOutcome.Running;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      charges += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(charges, 1, "an evicted write still spends the retry budget");
  assert.equal(logs.length, 1);
  assert.match(logs[0], UNMARKED_LOG_PATTERN);
});

test("ISS-4410 (whitlockk review): a genuine async rejection is propagated, not mapped to failed", async () => {
  const session = makeSession({ sessionId: "boom" });
  const logs: string[] = [];
  await assert.rejects(
    () =>
      importSessionBounded(
        importerFrom(() => Promise.reject(new Error("db locked"))),
        (m) => logs.push(m),
        session,
        HARNESS,
        SOURCE,
        TIMEOUT_MS
      ),
    DB_LOCKED_PATTERN
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "a propagated rejection logs no timeout");
});

test("ISS-4410 (whitlockk review): a synchronous importer throw is propagated and clears the timer", async () => {
  const session = makeSession({ sessionId: "sync-boom" });
  const logs: string[] = [];
  await assert.rejects(
    () =>
      importSessionBounded(
        importerFrom(() => {
          throw new Error("sync db failure");
        }),
        (m) => logs.push(m),
        session,
        HARNESS,
        SOURCE,
        TIMEOUT_MS
      ),
    SYNC_DB_FAILURE_PATTERN
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "a propagated sync throw logs no timeout");
});

test("ISS-4410: a resolve within the bound wins over the timer (timer does not also fire)", async () => {
  const session = makeSession({ sessionId: "fast" });
  const settled = deferred<ImportResult>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    importerFrom(() => settled.promise),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  settled.resolve({ skipped: false, reactivated: true });
  const result = await pending;
  assert.deepEqual(result, { skipped: false, reactivated: true });
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "cleared timer never logs a timeout");
});

function queuedProbe(taskSeq: number): WriteDispatchProbe {
  return { state: WriteDispatchState.Queued, taskSeq };
}

const DISPATCHED_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Dispatched,
  taskSeq: 1,
};
const ABSENT_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Absent,
  taskSeq: null,
};

function importerWaiting(
  importSession: Importer["importSession"],
  hasUndispatchedWrite: NonNullable<Importer["hasUndispatchedWrite"]>,
  onCancel?: () => void
): Importer {
  return {
    importSession,
    hasUndispatchedWrite,
    cancelInFlightWrite: () => {
      onCancel?.();
      return WriteQueueCancelOutcome.Queued;
    },
  };
}

async function drainDeadlineProbe(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

async function advanceRearmSlice(timeoutMs: number): Promise<void> {
  nodeTestTimers.tick(rearmSliceMs(timeoutMs));
  await drainDeadlineProbe();
}

test("ISS-7256: a write that never dispatched is NOT evicted at the bound — it is waited on", async () => {
  const session = makeSession({ sessionId: "queued-waiter" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  let cancels = 0;
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => queuedProbe(9),
      () => {
        cancels += 1;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await drainDeadlineProbe();
  assert.equal(cancels, 0, "a never-dispatched write is not evicted");
  assert.equal(
    logs.filter((m) => EXCEEDED_LOG_PATTERN.test(m)).length,
    0,
    "the source is not reported as skipped while its write is still queued"
  );
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    1,
    "the re-arm is reported once"
  );
  wedged.resolve({ skipped: false, reactivated: true });
  const result = await pending;
  assert.deepEqual(result, { skipped: false, reactivated: true });
  assert.equal(cancels, 0, "a completed waiter is never evicted");
});

test("ISS-7256: a DISPATCHED write still trips at the first bound (the ISS-4410 wedge is untouched)", async () => {
  const session = makeSession({ sessionId: "dispatched-wedge" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  let cancels = 0;
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => DISPATCHED_PROBE,
      () => {
        cancels += 1;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await expireDurableSettleGrace();
  const result = await pending;
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(cancels, 1, "the dispatched wedge is evicted exactly once");
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    0,
    "a dispatched write is never granted an extra window"
  );
  assert.equal(
    logs.filter((m) => UNMARKED_LOG_PATTERN.test(m)).length,
    1,
    "the source is left unmarked exactly as before ISS-7256"
  );
});

test("ISS-7256: an ABSENT probe takes the unchanged timeout path", async () => {
  const session = makeSession({ sessionId: "absent" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => ABSENT_PROBE
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await expireDurableSettleGrace();
  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    0,
    "no write of this session's was waiting, so nothing is extended"
  );
});

test("ISS-7256: queued → dispatched → a delayed 'queued' about a DIFFERENT task does not extend the bound", async () => {
  const session = makeSession({ sessionId: "moved-on" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  const answers: WriteDispatchProbe[] = [];
  let call = 0;
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => {
        call += 1;
        const probe = call === 1 ? queuedProbe(9) : queuedProbe(14);
        answers.push(probe);
        return probe;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await drainDeadlineProbe();
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    1,
    "the first observation earns one slice"
  );
  await advanceRearmSlice(TIMEOUT_MS);
  await expireDurableSettleGrace();

  assert.deepEqual(await pending, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.deepEqual(
    answers.map((probe) => probe.state),
    [WriteDispatchState.Queued, WriteDispatchState.Queued],
    "both answers said `queued` — the STATE word alone could not have refused"
  );
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    1,
    "the second slice is refused because the probed task moved"
  );
});

test("ISS-7256: a granted window is re-validated rather than handed out whole", async () => {
  const session = makeSession({ sessionId: "revalidated" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  let probes = 0;
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => {
        probes += 1;
        return queuedProbe(9);
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    LONG_TIMEOUT_MS
  );
  nodeTestTimers.tick(LONG_TIMEOUT_MS);
  await drainDeadlineProbe();
  assert.equal(probes, 1);
  assert.ok(
    rearmSliceMs(LONG_TIMEOUT_MS) < LONG_TIMEOUT_MS,
    "a slice must be shorter than the bound, or re-validation buys nothing"
  );
  await advanceRearmSlice(LONG_TIMEOUT_MS);
  assert.equal(
    probes,
    2,
    "the bound re-asks after a slice, so a write that dispatched mid-grant is caught within it"
  );
  wedged.resolve({ skipped: false, reactivated: true });
  assert.deepEqual(await pending, { skipped: false, reactivated: true });
});

test("ISS-7256: the granted time is CAPPED — a permanently starved write still reaches a terminal outcome", async () => {
  const session = makeSession({ sessionId: "starved" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  let cancels = 0;
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => queuedProbe(9),
      () => {
        cancels += 1;
      }
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await drainDeadlineProbe();
  for (let slice = 0; slice < 4; slice++) {
    nodeTestTimers.tick(TIMEOUT_MS);
    await drainDeadlineProbe();
  }
  await expireDurableSettleGrace();
  const result = await pending;
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    2,
    "exactly 2000ms of extra waiting was granted, in slices, and then no more"
  );
  assert.equal(cancels, 1, "the starved write is evicted once at the cap");
});

test("ISS-7256: a probe that REJECTS takes the unchanged timeout path", async () => {
  const session = makeSession({ sessionId: "probe-reject" });
  const wedged = deferred<ImportResult>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    importerWaiting(
      () => wedged.promise,
      () => Promise.reject(new Error("db host gone"))
    ),
    (m) => logs.push(m),
    session,
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  await expireDurableSettleGrace();
  const result = await pending;
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    failed: true,
  });
  assert.equal(
    logs.filter((m) => REARM_LOG_PATTERN.test(m)).length,
    0,
    "a lost probe answer never extends the bound"
  );
});
