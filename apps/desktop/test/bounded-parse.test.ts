import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "vitest";
import {
  HISTORICAL_PARSE_ENQUEUE_CEILING_FACTOR,
  parseSourceBounded,
} from "../src/main/collectors/engine/bounded-parse.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { deferred } from "./deferred.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const TIMEOUT_MS = 1000;
const HARNESS = "claude";
const SOURCE = "/tmp/poison.jsonl";
const EXCEEDED_LOG_PATTERN = /exceeded 1000ms/;
const NEVER_DISPATCHED_LOG_PATTERN = /enqueue ceiling \(never dispatched\)/;
const PARSE_FAILED_PATTERN = /parse failed/;

beforeEach(() => {
  nodeTestTimers.enable(["setTimeout"]);
});

afterEach(() => {
  nodeTestTimers.reset();
});

test("ISS-4444: passes settled parse sessions straight through", async () => {
  const sessions = [makeSession({ sessionId: "s1" })];
  const logs: string[] = [];
  const outcome = await parseSourceBounded(
    (_source, onDispatch) => {
      onDispatch();
      return Promise.resolve(sessions);
    },
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  assert.deepEqual(outcome, { timedOut: false, sessions });
  assert.equal(logs.length, 0, "a clean parse logs nothing");
});

test("ISS-4444: a wedged parse resolves to timedOut after the bound and fires the abort hook", async () => {
  const wedged = deferred<NormalizedSession[]>();
  const logs: string[] = [];
  let aborted = 0;
  const pending = parseSourceBounded(
    (_source, onDispatch) => {
      onDispatch();
      return wedged.promise;
    },
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      aborted += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  const outcome = await pending;
  assert.deepEqual(outcome, { timedOut: true });
  assert.equal(aborted, 1, "the worker-turn abort hook fired once on timeout");
  assert.equal(logs.length, 1);
  assert.match(logs[0], EXCEEDED_LOG_PATTERN);
  wedged.resolve([makeSession({ sessionId: "late" })]);
  assert.deepEqual(await pending, { timedOut: true });
});

test("ISS-4444: a genuine async rejection is propagated, not mapped to timedOut", async () => {
  const logs: string[] = [];
  await assert.rejects(
    () =>
      parseSourceBounded(
        (_source, onDispatch) => {
          onDispatch();
          return Promise.reject(new Error("parse failed"));
        },
        (m) => logs.push(m),
        HARNESS,
        SOURCE,
        TIMEOUT_MS
      ),
    PARSE_FAILED_PATTERN
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "a propagated rejection logs no timeout");
});

test("ISS-4444: a synchronous parser throw is propagated and clears the timer", async () => {
  const logs: string[] = [];
  await assert.rejects(
    () =>
      parseSourceBounded(
        (_source, onDispatch) => {
          onDispatch();
          throw new Error("parse failed");
        },
        (m) => logs.push(m),
        HARNESS,
        SOURCE,
        TIMEOUT_MS
      ),
    PARSE_FAILED_PATTERN
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "a propagated sync throw logs no timeout");
});

test("ISS-4444: a resolve within the bound wins over the timer (no abort, no timeout log)", async () => {
  const settled = deferred<NormalizedSession[]>();
  const logs: string[] = [];
  let aborted = 0;
  const pending = parseSourceBounded(
    (_source, onDispatch) => {
      onDispatch();
      return settled.promise;
    },
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      aborted += 1;
    }
  );
  const sessions = [makeSession({ sessionId: "fast" })];
  settled.resolve(sessions);
  assert.deepEqual(await pending, { timedOut: false, sessions });
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(aborted, 0, "no abort on a clean parse");
  assert.equal(logs.length, 0, "cleared timer never logs a timeout");
});

test("ISS-4572: the deadline does not start until dispatch; queue-wait before dispatch is not charged", async () => {
  const wedged = deferred<NormalizedSession[]>();
  const dispatch = deferred<void>();
  const logs: string[] = [];
  let aborted = 0;
  const pending = parseSourceBounded(
    (_source, onDispatch) => {
      dispatch.promise.then(onDispatch, () => undefined).catch(() => undefined);
      return wedged.promise;
    },
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      aborted += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS * 5);
  assert.equal(aborted, 0, "no abort while merely queued (deadline not armed)");
  assert.equal(logs.length, 0, "no spurious timeout logged for queue wait");

  dispatch.resolve();
  await dispatch.promise;
  nodeTestTimers.tick(TIMEOUT_MS - 1);
  assert.equal(aborted, 0, "still within the post-dispatch bound");
  assert.equal(logs.length, 0);
  nodeTestTimers.tick(1);
  assert.deepEqual(await pending, { timedOut: true });
  assert.equal(aborted, 1, "abort fires exactly once, only after dispatch");
  assert.equal(logs.length, 1);
  assert.match(logs[0], EXCEEDED_LOG_PATTERN);
  wedged.resolve([]);
});

test("ISS-4444: a throwing abort hook does not fail the timeout resolve", async () => {
  const wedged = deferred<NormalizedSession[]>();
  const pending = parseSourceBounded(
    (_source, onDispatch) => {
      onDispatch();
      return wedged.promise;
    },
    () => {},
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      throw new Error("abort blew up");
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, { timedOut: true });
  wedged.resolve([]);
});

test("ISS-4572 (whitlockk / T9): the enqueue ceiling backstops a parse whose onDispatch is NEVER fired", async () => {
  const wedged = deferred<NormalizedSession[]>();
  const logs: string[] = [];
  let aborted = 0;
  const ceilingMs = TIMEOUT_MS * HISTORICAL_PARSE_ENQUEUE_CEILING_FACTOR;
  const pending = parseSourceBounded(
    (_source, _onDispatch) => wedged.promise,
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS,
    () => {
      aborted += 1;
    }
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  assert.equal(logs.length, 0, "no dispatch-scoped timeout without dispatch");
  nodeTestTimers.tick(ceilingMs - TIMEOUT_MS * 2);
  assert.deepEqual(await pending, { timedOut: true });
  assert.equal(aborted, 1, "the ceiling still aborts the wedged worker turn");
  assert.equal(logs.length, 1);
  assert.match(logs[0], NEVER_DISPATCHED_LOG_PATTERN);
  wedged.resolve([]);
});

test("ISS-4572 (whitlockk / T9): a normal dispatch clears the enqueue ceiling so queue wait is never charged", async () => {
  const wedged = deferred<NormalizedSession[]>();
  const dispatch = deferred<void>();
  const logs: string[] = [];
  const pending = parseSourceBounded(
    (_source, onDispatch) => {
      dispatch.promise.then(onDispatch, () => undefined).catch(() => undefined);
      return wedged.promise;
    },
    (m) => logs.push(m),
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );
  nodeTestTimers.tick(TIMEOUT_MS * 2);
  dispatch.resolve();
  await dispatch.promise;
  nodeTestTimers.tick(TIMEOUT_MS);
  assert.deepEqual(await pending, { timedOut: true });
  assert.equal(logs.length, 1);
  assert.match(logs[0], EXCEEDED_LOG_PATTERN);
  assert.doesNotMatch(logs[0], NEVER_DISPATCHED_LOG_PATTERN);
  wedged.resolve([]);
});
