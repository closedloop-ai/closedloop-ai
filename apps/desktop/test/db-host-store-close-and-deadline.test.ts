import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { CLOSE_ACK_TIMEOUT_MS } from "../src/main/database/db-host/db-host-client.js";
import {
  createDbStoreClient,
  type DbStoreWorkerHandle,
} from "../src/main/database/db-host/db-store-client.js";
import {
  STORE_CLOSE_DEADLINE_MS,
  STORE_HEAVY_DEADLINE_MS,
  STORE_INVOKE_DEADLINE_MS,
  STORE_OPEN_DEADLINE_MS,
  STORE_UNRESPONSIVE_DEADLINE_MS,
} from "../src/main/database/db-host/db-store-deadlines.js";
import {
  type DbStoreRequest,
  DbStoreRequestKind,
  type DbStoreResponse,
  DbStoreResponseKind,
} from "../src/main/database/db-host/db-store-protocol.js";
import { isDbStoreOpDeadlineError } from "../src/shared/db-store-op-deadline-error.js";
import {
  isStoreOpenTimeoutError,
  isTransientDbHostError,
} from "../src/shared/transient-db-host-error.js";

const CLOSE_GIVE_UP_LOG = /did not acknowledge close/;
const DEADLINE_REJECTION = /did not answer within its \d+ms deadline/;
const DEADLINE_NAMES_THE_OP = /sessions\.getAll/;
const DEADLINE_REPORTS_ELAPSED = /\((\d+)ms since it was posted\)/;
const UNRESPONSIVE_DEATH = /store thread is unresponsive/;
const LATE_ANSWER_LOG =
  /(succeeded|failed) \d+ms after it was posted, past its deadline/;
const GAVE_UP_LOG = /never answered; giving up on it \d+ms after it was posted/;
const TRIP_LOG =
  /missed its \d+ms deadline after \d+ms; failing that op only, the store thread is still up/;
const IMPORT_OP = "importer.importSession";

type Listeners = {
  message?: (value: unknown) => void;
  error?: (error: Error) => void;
  exit?: (code: number) => void;
};

type Clock = {
  setTimeoutFn: typeof setTimeout;
  clearTimeoutFn: typeof clearTimeout;
  now: () => number;
  advance: (ms: number) => void;
};

function makeClock(): Clock {
  const timers = new Map<number, { at: number; fn: () => void }>();
  let now = 0;
  let nextTimer = 1;
  const set = (fn: () => void, ms?: number) => {
    const handle = nextTimer;
    nextTimer += 1;
    timers.set(handle, { at: now + (ms ?? 0), fn });
    return handle;
  };
  const clear = (handle?: unknown) => {
    timers.delete(handle as number);
  };
  return {
    setTimeoutFn: set as unknown as typeof setTimeout,
    clearTimeoutFn: clear as unknown as typeof clearTimeout,
    now: () => now,
    advance(ms: number) {
      now += ms;
      for (const [handle, entry] of [...timers]) {
        if (entry.at <= now) {
          timers.delete(handle);
          entry.fn();
        }
      }
    },
  };
}

type Harness = {
  client: ReturnType<typeof createDbStoreClient>;
  clock: Clock;
  sent: DbStoreRequest[];
  deaths: string[];
  logs: string[];
  emit: (message: DbStoreResponse) => void;
  emitError: (error: Error) => void;
  emitExit: (code: number) => void;
};

async function makeOpenedHarness(): Promise<Harness> {
  const harness = makeHarness();
  const open = harness.client.open({ dataDir: "/tmp/db-store-close-test" });
  harness.emit({ kind: DbStoreResponseKind.Opened });
  await open;
  harness.sent.length = 0;
  return harness;
}

function makeHarness(): Harness {
  const listeners: Listeners = {};
  const sent: DbStoreRequest[] = [];
  const deaths: string[] = [];
  const logs: string[] = [];
  const clock = makeClock();
  const worker: DbStoreWorkerHandle = {
    on(
      event: "message" | "error" | "exit",
      listener: (payload: never) => void
    ) {
      Reflect.set(listeners, event, listener);
      return worker;
    },
    postMessage(message: DbStoreRequest) {
      sent.push(message);
    },
    terminate() {
      return Promise.resolve(0);
    },
  };
  const emit = (message: DbStoreResponse) => listeners.message?.(message);
  const client = createDbStoreClient({
    onEmit: () => undefined,
    onSessionTerminal: () => undefined,
    onCommittedWrite: () => undefined,
    onWriteTask: () => undefined,
    onLog: (message) => logs.push(message),
    onDurableLog: () => undefined,
    onTelemetry: () => undefined,
    onDeath: (reason) => deaths.push(reason),
    createWorker: () => worker,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    nowFn: clock.now,
  });
  return {
    client,
    clock,
    sent,
    deaths,
    logs,
    emit,
    emitError: (error: Error) => listeners.error?.(error),
    emitExit: (code: number) => listeners.exit?.(code),
  };
}

describe("ISS-8246 M1: the inner close is bounded", () => {
  it("resolves as soon as the store acknowledges", async () => {
    const harness = await makeOpenedHarness();
    const closing = harness.client.close();
    assert.deepEqual(harness.sent, [{ kind: DbStoreRequestKind.Close }]);
    harness.emit({ kind: DbStoreResponseKind.Closed });
    await closing;
    assert.deepEqual(harness.logs, []);
  });

  it("gives up in time for the dispatcher to still ack main", async () => {
    assert.ok(
      STORE_CLOSE_DEADLINE_MS < CLOSE_ACK_TIMEOUT_MS,
      "the inner close budget must fit inside main's whole-close budget"
    );

    const harness = await makeOpenedHarness();
    let settled = false;
    const closing = harness.client.close().then(() => {
      settled = true;
    });

    harness.clock.advance(STORE_CLOSE_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.equal(
      settled,
      false,
      "the dispatcher must not abandon the store before its budget elapses"
    );

    harness.clock.advance(1);
    await closing;
    assert.equal(settled, true);
    assert.equal(harness.logs.length, 1);
    assert.match(harness.logs[0], CLOSE_GIVE_UP_LOG);
    assert.deepEqual(harness.deaths, []);
  });
});

describe("ISS-8246 M1: a store-thread death classifies as TRANSIENT", () => {
  it("marks an exit and a worker error transient, but NOT a deadline trip", async () => {
    const exited = await makeOpenedHarness();
    const onExit = rejectionOf(exited.client.execute("sessions.getAll", []));
    exited.emitExit(5);

    const errored = await makeOpenedHarness();
    const onError = rejectionOf(errored.client.execute("sessions.getAll", []));
    errored.emitError(new Error("worker blew up"));

    const afterDeath = rejectionOf(
      exited.client.execute("sessions.getAll", [])
    );

    for (const [label, pending] of [
      ["exit", onExit],
      ["worker error", onError],
      ["invoke after death", afterDeath],
    ] as const) {
      const error = await pending;
      assert.ok(
        isTransientDbHostError(error),
        `a store-thread ${label} must classify transient, got: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    const timedOut = await makeOpenedHarness();
    const onDeadline = rejectionOf(
      timedOut.client.execute("sessions.getAll", [])
    );
    timedOut.clock.advance(STORE_INVOKE_DEADLINE_MS);
    const deadlineError = await onDeadline;
    assert.equal(
      isTransientDbHostError(deadlineError),
      false,
      `a deadline trip must NOT classify transient, got: ${
        deadlineError instanceof Error
          ? deadlineError.message
          : String(deadlineError)
      }`
    );
    assert.ok(
      isDbStoreOpDeadlineError(deadlineError),
      "and it must be recognizable to the fire-and-forget guard, or a write with no caller crashes the app"
    );
    assert.deepEqual(timedOut.deaths, []);
  });
});

function rejectionOf(pending: Promise<unknown>): Promise<unknown> {
  return pending.then(
    () => new Error("expected a rejection, got a resolved value"),
    (error: unknown) => error
  );
}

describe("ISS-8246 M1: an op queued behind a heavy op is not measured yet", () => {
  it("holds a queued read to the heavy backstop, then re-arms it on settle", async () => {
    const harness = await makeOpenedHarness();
    const importing = outcomeOf(harness.client.execute(IMPORT_OP, []));
    const read = outcomeOf(harness.client.execute("sessions.getAll", []));

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await Promise.resolve();
    assert.equal(
      read.settled,
      null,
      "a read the store has not seen yet is not late"
    );
    assert.equal(importing.settled, null, "and the import must survive it");
    assert.deepEqual(harness.deaths, []);

    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: null,
    });
    await importing.done;
    assert.equal(importing.settled, "resolved");

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.equal(
      read.settled,
      null,
      "the re-armed budget runs from the heavy op settling, not from the post"
    );

    harness.clock.advance(1);
    await read.done;
    assert.match(String(read.settled), DEADLINE_REJECTION);
    assert.deepEqual(harness.deaths, []);
  });

  it("keeps its own budget for a read posted BEFORE the heavy op", async () => {
    const harness = await makeOpenedHarness();
    const read = outcomeOf(harness.client.execute("sessions.getAll", []));
    const importing = outcomeOf(harness.client.execute(IMPORT_OP, []));

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await read.done;
    assert.match(String(read.settled), DEADLINE_REJECTION);
    assert.deepEqual(harness.deaths, []);
    assert.equal(
      importing.settled,
      null,
      "the import must outlive a read that expired beside it"
    );
  });

  it("waits for the LAST heavy op before re-arming", async () => {
    const harness = await makeOpenedHarness();
    const first = outcomeOf(harness.client.execute(IMPORT_OP, []));
    const second = outcomeOf(harness.client.execute(IMPORT_OP, []));
    const read = outcomeOf(harness.client.execute("sessions.getAll", []));

    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: null,
    });
    await first.done;

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await Promise.resolve();
    assert.equal(
      read.settled,
      null,
      "one of two heavy ops settling has not freed the store thread"
    );
    assert.deepEqual(harness.deaths, []);
    assert.equal(second.settled, null);
  });
});

function outcomeOf(pending: Promise<unknown>): {
  done: Promise<void>;
  settled: string | null;
} {
  const state: { done: Promise<void>; settled: string | null } = {
    settled: null,
    done: pending.then(
      () => {
        state.settled = "resolved";
      },
      (error: Error) => {
        state.settled = error.message;
      }
    ),
  };
  return state;
}

describe("ISS-8773: a missed deadline fails its own op, not the store", () => {
  it("rejects only the late op, once its budget elapses", async () => {
    const harness = await makeOpenedHarness();
    const op = outcomeOf(harness.client.execute("sessions.getAll", []));

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.equal(
      op.settled,
      null,
      "an op inside its budget must not be cut off — these deadlines are hang backstops, not budgets"
    );

    harness.clock.advance(1);
    await op.done;
    assert.match(String(op.settled), DEADLINE_REJECTION);
    assert.match(String(op.settled), DEADLINE_NAMES_THE_OP);
    assert.deepEqual(harness.deaths, []);
  });

  it("leaves every unrelated in-flight op running, and lets it complete", async () => {
    const harness = await makeOpenedHarness();
    const slow = outcomeOf(harness.client.execute("sessions.getAll", []));
    harness.clock.advance(STORE_INVOKE_DEADLINE_MS - 1);
    const unrelatedA = harness.client.execute("dashboard.getSkills", []);
    const unrelatedB = harness.client.execute("dashboard.getTools", []);

    harness.clock.advance(1);
    await slow.done;
    assert.match(String(slow.settled), DEADLINE_REJECTION);
    assert.deepEqual(harness.deaths, []);

    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 2,
      ok: true,
      value: "skills",
    });
    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 3,
      ok: true,
      value: "tools",
    });
    assert.equal(await unrelatedA, "skills");
    assert.equal(await unrelatedB, "tools");
  });

  it("reports the elapsed since the POST, not the budget it was last armed against", async () => {
    const harness = await makeOpenedHarness();
    const importing = harness.client.execute(IMPORT_OP, []);
    const read = outcomeOf(harness.client.execute("sessions.getAll", []));

    const waitedBehindHeavyMs = 259_665;
    harness.clock.advance(waitedBehindHeavyMs);
    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: null,
    });
    await importing;

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await read.done;
    const elapsed = DEADLINE_REPORTS_ELAPSED.exec(String(read.settled));
    assert.ok(elapsed, `no elapsed in the failure: ${read.settled}`);
    assert.equal(
      Number(elapsed[1]),
      waitedBehindHeavyMs + STORE_INVOKE_DEADLINE_MS
    );
  });

  it("releases the heavy accounting when an overdue heavy op answers late", async () => {
    const harness = await makeOpenedHarness();
    const importing = outcomeOf(harness.client.execute(IMPORT_OP, []));
    harness.clock.advance(STORE_HEAVY_DEADLINE_MS);
    await importing.done;
    assert.match(String(importing.settled), DEADLINE_REJECTION);
    assert.deepEqual(harness.deaths, []);

    const read = outcomeOf(harness.client.execute("sessions.getAll", []));
    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: null,
    });
    await Promise.resolve();
    assert.match(harness.logs.at(-1) ?? "", LATE_ANSWER_LOG);

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await read.done;
    assert.match(String(read.settled), DEADLINE_REJECTION);
  });

  it("stops holding the heavy slot when an overdue op never answers at all", async () => {
    const harness = await makeOpenedHarness();
    const stuck = outcomeOf(harness.client.execute(IMPORT_OP, []));
    harness.clock.advance(STORE_HEAVY_DEADLINE_MS);
    await stuck.done;
    assert.match(String(stuck.settled), DEADLINE_REJECTION);

    const answerSomethingElse = async (id: number): Promise<void> => {
      const other = harness.client.execute("sessions.getAll", []);
      harness.emit({
        kind: DbStoreResponseKind.Result,
        id,
        ok: true,
        value: null,
      });
      await other;
    };
    await answerSomethingElse(2);
    harness.clock.advance(STORE_HEAVY_DEADLINE_MS - 1);
    await answerSomethingElse(3);
    assert.deepEqual(harness.deaths, [], "a store that answers is not wedged");

    harness.clock.advance(1);
    await Promise.resolve();
    assert.match(harness.logs.at(-1) ?? "", GAVE_UP_LOG);
    assert.deepEqual(harness.deaths, []);

    const read = outcomeOf(harness.client.execute("sessions.getAll", []));
    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await read.done;
    assert.match(String(read.settled), DEADLINE_REJECTION);
  });

  it("names the op and the elapsed the moment the deadline trips", async () => {
    const harness = await makeOpenedHarness();
    const op = outcomeOf(harness.client.execute("sessions.getAll", []));
    assert.deepEqual(
      harness.logs,
      [],
      "nothing is said before the budget runs"
    );

    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await op.done;
    assert.match(harness.logs.at(-1) ?? "", TRIP_LOG);
    assert.match(harness.logs.at(-1) ?? "", DEADLINE_NAMES_THE_OP);
  });
});

describe("ISS-8773: death is reserved for a store that answers nothing", () => {
  it("kills a store that has gone silent under an outstanding op", async () => {
    const harness = await makeOpenedHarness();
    const op = outcomeOf(harness.client.execute("sessions.getAll", []));

    harness.clock.advance(STORE_UNRESPONSIVE_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.deepEqual(
      harness.deaths,
      [],
      "a store inside the silence window is not yet wedged"
    );

    harness.clock.advance(1);
    await op.done;
    assert.equal(harness.deaths.length, 1);
    assert.match(harness.deaths[0], UNRESPONSIVE_DEATH);
  });

  it("does not let an abandoned op's silence window convict a later one", async () => {
    const harness = await makeOpenedHarness();
    const abandoned = outcomeOf(harness.client.execute("sessions.getAll", []));
    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await abandoned.done;
    harness.clock.advance(STORE_INVOKE_DEADLINE_MS);
    await Promise.resolve();
    assert.match(harness.logs.at(-1) ?? "", GAVE_UP_LOG);

    const postedAt = 2 * STORE_INVOKE_DEADLINE_MS;
    harness.clock.advance(STORE_UNRESPONSIVE_DEADLINE_MS - postedAt - 1);
    const later = outcomeOf(harness.client.execute(IMPORT_OP, []));
    harness.clock.advance(1);
    await Promise.resolve();
    assert.deepEqual(
      harness.deaths,
      [],
      "an op posted 1ms ago has not gone silent"
    );

    harness.clock.advance(STORE_UNRESPONSIVE_DEADLINE_MS - 1);
    await later.done;
    assert.equal(harness.deaths.length, 1);
    assert.match(harness.deaths[0], UNRESPONSIVE_DEATH);
  });

  it("spares a store that answered something, however late", async () => {
    const harness = await makeOpenedHarness();
    const first = outcomeOf(harness.client.execute("sessions.getAll", []));
    harness.clock.advance(STORE_INVOKE_DEADLINE_MS - 1);
    const second = harness.client.execute("dashboard.getTools", []);

    harness.clock.advance(1);
    await first.done;
    assert.match(String(first.settled), DEADLINE_REJECTION);

    harness.emit({
      kind: DbStoreResponseKind.Result,
      id: 2,
      ok: true,
      value: "tools",
    });
    assert.equal(await second, "tools");

    harness.clock.advance(STORE_UNRESPONSIVE_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.deepEqual(harness.deaths, []);
  });
});

describe("ISS-8773: the deadline values themselves", () => {
  it("pins each budget against an independently written literal", () => {
    assert.equal(STORE_INVOKE_DEADLINE_MS, 300_000);
    assert.equal(STORE_HEAVY_DEADLINE_MS, 3_600_000);
    assert.equal(STORE_UNRESPONSIVE_DEADLINE_MS, 3_900_000);
  });
});

describe("ISS-9197: the store-open deadline is a distinct classification", () => {
  it("rejects with a message the boot path reads as a timeout", async () => {
    const harness = makeHarness();
    const open = harness.client.open({
      dataDir: "/tmp/db-store-open-deadline",
    });
    let settled = false;
    const outcome = open.then(
      (): unknown => {
        settled = true;
        return null;
      },
      (error: unknown) => {
        settled = true;
        return error;
      }
    );

    harness.clock.advance(STORE_OPEN_DEADLINE_MS - 1);
    await Promise.resolve();
    assert.equal(
      settled,
      false,
      "the open must survive right up to its deadline; a shorter wait would fail a legal open"
    );

    harness.clock.advance(1);
    const error = await outcome;

    assert.ok(
      isStoreOpenTimeoutError(error),
      "the boot path cannot retry a timeout it cannot recognise"
    );
    assert.ok(isTransientDbHostError(error));
  });

  it("does NOT read a deterministic store death as a timeout", async () => {
    const harness = makeHarness();
    const open = harness.client.open({ dataDir: "/tmp/db-store-open-corrupt" });
    const outcome = open.then(
      () => null,
      (error: unknown) => error
    );
    harness.emitError(
      new Error("SQLITE_CORRUPT: database disk image is malformed")
    );
    const error = await outcome;

    assert.equal(
      isStoreOpenTimeoutError(error),
      false,
      "a store that died on its own contents must not be retried as a timeout"
    );
  });
});
