import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createAgentDashboardRuntimeLifecycle } from "../src/main/dashboard/agent-dashboard-runtime-lifecycle.js";

const Step = {
  BeginClosing: "db-host:beginClosing",
  Teardown: "runtime:teardown",
  DbHostClose: "db-host:close",
} as const;
type Step = (typeof Step)[keyof typeof Step];

function createHarness(
  options: { teardownError?: Error; drainError?: Error } = {}
) {
  const calls: Step[] = [];
  const lifecycle = createAgentDashboardRuntimeLifecycle({
    beginClosing: () => {
      calls.push(Step.BeginClosing);
    },
    close: () => {
      calls.push(Step.DbHostClose);
      return options.drainError
        ? Promise.reject(options.drainError)
        : Promise.resolve();
    },
  });
  const teardown = () => {
    calls.push(Step.Teardown);
    return options.teardownError
      ? Promise.reject(options.teardownError)
      : Promise.resolve();
  };
  return { calls, lifecycle, teardown };
}

describe("agent dashboard runtime lifecycle — shutdown", () => {
  test("close() drains the db host AFTER the runtime teardown, not before", async () => {
    const { calls, lifecycle, teardown } = createHarness();

    lifecycle.beginClosing();
    await lifecycle.close(teardown);

    assert.deepEqual(calls, [
      Step.BeginClosing,
      Step.Teardown,
      Step.DbHostClose,
    ]);
  });

  test("close() without a preceding beginClosing() still tears down and drains", async () => {
    const { calls, lifecycle, teardown } = createHarness();

    await lifecycle.close(teardown);

    assert.deepEqual(calls, [Step.Teardown, Step.DbHostClose]);
  });

  test("a second close() runs neither the teardown nor the drain again", async () => {
    const { calls, lifecycle, teardown } = createHarness();

    await lifecycle.close(teardown);
    await lifecycle.close(teardown);

    assert.deepEqual(
      calls,
      [Step.Teardown, Step.DbHostClose],
      "a re-entrant close must not double-drain the db host"
    );
    assert.equal(
      lifecycle.isClosed(),
      true,
      "and the runtime reports itself closed — the one gate every background task, scheduler start and collector restart in the runtime re-checks"
    );
  });

  test("a close() racing an in-flight close() does not start a second teardown", async () => {
    const calls: Step[] = [];
    let releaseTeardown = (): void => {
      throw new Error("the teardown was never entered");
    };
    const lifecycle = createAgentDashboardRuntimeLifecycle({
      beginClosing: () => calls.push(Step.BeginClosing),
      close: () => {
        calls.push(Step.DbHostClose);
        return Promise.resolve();
      },
    });
    const teardown = () =>
      new Promise<void>((resolve) => {
        calls.push(Step.Teardown);
        releaseTeardown = resolve;
      });

    const first = lifecycle.close(teardown);
    const second = lifecycle.close(teardown);
    assert.deepEqual(calls, [Step.Teardown]);
    releaseTeardown();
    await Promise.all([first, second]);

    assert.deepEqual(calls, [Step.Teardown, Step.DbHostClose]);
  });

  test("a rejecting teardown still drains the db host, and still reaches the caller", async () => {
    const teardownError = new Error("collector teardown exploded");
    const { calls, lifecycle, teardown } = createHarness({ teardownError });

    await assert.rejects(lifecycle.close(teardown), {
      message: teardownError.message,
    });

    assert.deepEqual(calls, [Step.Teardown, Step.DbHostClose]);
  });

  test("a close() behind that rejection stays a no-op — the drain already ran", async () => {
    const { calls, lifecycle, teardown } = createHarness({
      teardownError: new Error("collector teardown exploded"),
    });
    await assert.rejects(lifecycle.close(teardown));

    await lifecycle.close(teardown);

    assert.deepEqual(calls, [Step.Teardown, Step.DbHostClose]);
    assert.equal(lifecycle.isClosed(), true);
  });

  test("when the drain fails too, BOTH causes reach the caller", async () => {
    const teardownError = new Error("collector teardown exploded");
    const drainError = new Error("db host would not drain");
    const { lifecycle, teardown } = createHarness({
      teardownError,
      drainError,
    });

    const raised = await lifecycle.close(teardown).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(raised instanceof AggregateError);
    assert.deepEqual(raised.errors, [teardownError, drainError]);
    assert.ok(raised.message.includes(teardownError.message));
    assert.ok(raised.message.includes(drainError.message));
  });

  test("a drain that fails on its own propagates unwrapped", async () => {
    const drainError = new Error("db host would not drain");
    const { calls, lifecycle, teardown } = createHarness({ drainError });

    await assert.rejects(lifecycle.close(teardown), {
      message: drainError.message,
    });

    assert.deepEqual(calls, [Step.Teardown, Step.DbHostClose]);
  });

  test("beginClosing() twice opens the window twice and closes nothing", () => {
    const { calls, lifecycle } = createHarness();

    lifecycle.beginClosing();
    lifecycle.beginClosing();

    assert.deepEqual(calls, [Step.BeginClosing, Step.BeginClosing]);
    assert.equal(
      lifecycle.isClosed(),
      false,
      "beginClosing only opens the shutdown window; the runtime is still live"
    );
  });

  test("beginClosing() after close() still only forwards", async () => {
    const { calls, lifecycle, teardown } = createHarness();

    await lifecycle.close(teardown);
    lifecycle.beginClosing();

    assert.deepEqual(calls, [
      Step.Teardown,
      Step.DbHostClose,
      Step.BeginClosing,
    ]);
  });
});

describe("agent dashboard runtime lifecycle — start/stop", () => {
  test("start installs one attempt and every later caller joins it", () => {
    const { lifecycle } = createHarness();
    let begins = 0;
    const begin = () => {
      begins += 1;
      return Promise.resolve();
    };

    const first = lifecycle.ensureStarted(begin);
    const second = lifecycle.ensureStarted(begin);

    assert.equal(begins, 1, "a second start must not bind a second listener");
    assert.equal(second, first, "and must hand back the in-flight attempt");
    assert.equal(lifecycle.isCurrentStart(first), true);
  });

  test("stop() discards the in-flight start so its continuation goes stale", () => {
    const { lifecycle } = createHarness();
    const started = lifecycle.ensureStarted(() => Promise.resolve());

    assert.equal(lifecycle.beginStop(), true);

    assert.equal(lifecycle.isClosed(), false);
    assert.equal(
      lifecycle.isCurrentStart(started),
      false,
      "the start a stop() discarded must not be recognised as current"
    );
  });

  test("a start after a stop is a NEW attempt, and the old one stays stale", () => {
    const { lifecycle } = createHarness();
    const first = lifecycle.ensureStarted(() => Promise.resolve());
    lifecycle.beginStop();

    const second = lifecycle.ensureStarted(() => Promise.resolve());

    assert.notEqual(second, first);
    assert.equal(lifecycle.isCurrentStart(second), true);
    assert.equal(
      lifecycle.isCurrentStart(first),
      false,
      "a superseded start must never re-arm the collectors"
    );
  });

  test("stop() before any start is allowed and starts nothing", () => {
    const { calls, lifecycle } = createHarness();

    assert.equal(lifecycle.beginStop(), true);

    assert.deepEqual(calls, []);
    assert.equal(lifecycle.isClosed(), false);
  });

  test("stop() after close() is refused, so its teardown never runs", async () => {
    const { lifecycle, teardown } = createHarness();
    await lifecycle.close(teardown);

    assert.equal(
      lifecycle.beginStop(),
      false,
      "a stop arriving behind a completed close must no-op, not re-run the teardown"
    );
  });

  test("start after close() never invokes begin", async () => {
    const { lifecycle, teardown } = createHarness();
    await lifecycle.close(teardown);
    let begins = 0;

    const started = lifecycle.ensureStarted(() => {
      begins += 1;
      return Promise.resolve();
    });
    await started;

    assert.equal(
      begins,
      0,
      "no listener may be bound behind a completed teardown"
    );
    assert.equal(
      lifecycle.isCurrentStart(started),
      false,
      "and the resolved stand-in must not read as a live start"
    );
  });
});
