import assert from "node:assert/strict";
import { test } from "vitest";
import { QuiesceOutcome } from "../src/main/lifecycle/sync-lane-quiesce.js";
import {
  deferred,
  fakeExecutor,
  fakeScheduler,
  fakeStore,
  fingerprint,
  flush,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";

const BUDGET_MS = 2000;

test("ISS-4903: quiesce reports timed_out while a started drain is still uploading", async () => {
  const scheduler = fakeScheduler();
  const upload = deferred();
  const started = deferred();
  const { service } = makeService({
    store: fakeStore([fingerprint()]),
    scheduler: scheduler.scheduler,
    executor: fakeExecutor({
      syncFile: async () => {
        started.resolve();
        await upload.promise;
        return { kind: "uploaded", caughtUp: true };
      },
    }),
  });

  service.start();
  await started.promise;

  service.stop();

  assert.equal(
    await service.quiesce(BUDGET_MS, {
      setTimeoutFn: ((callback: () => void) => {
        callback();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }) as unknown as typeof setTimeout,
      clearTimeoutFn: (() => undefined) as unknown as typeof clearTimeout,
    }),
    QuiesceOutcome.TimedOut,
    "an upload still in flight after stop() must be reported, not hidden"
  );

  upload.resolve();
  await flush();
});

test("ISS-4903: quiesce drains once the in-flight drain completes", async () => {
  const scheduler = fakeScheduler();
  const upload = deferred();
  const started = deferred();
  const { service } = makeService({
    store: fakeStore([fingerprint()]),
    scheduler: scheduler.scheduler,
    executor: fakeExecutor({
      syncFile: async () => {
        started.resolve();
        await upload.promise;
        return { kind: "uploaded", caughtUp: true };
      },
    }),
  });

  service.start();
  await started.promise;
  service.stop();

  const quiescing = service.quiesce(BUDGET_MS);
  upload.resolve();

  assert.equal(
    await quiescing,
    QuiesceOutcome.Drained,
    "a lane that finishes inside the budget reports drained"
  );
});

test("ISS-4903: an idle lane quiesces immediately (shutdown is not slowed for nothing)", async () => {
  const scheduler = fakeScheduler();
  const { service } = makeService({
    store: fakeStore([]),
    scheduler: scheduler.scheduler,
  });

  service.start();
  await flush();
  service.stop();

  assert.equal(await service.quiesce(BUDGET_MS), QuiesceOutcome.Drained);
});

test("ISS-4903: a lane task that FAILS still drains (a failed tick is finished work)", async () => {
  const scheduler = fakeScheduler();
  const logs: string[] = [];
  const failing = deferred();
  const started = deferred();
  const { service, store } = makeService({
    store: fakeStore([fingerprint()]),
    scheduler: scheduler.scheduler,
    log: (message: string) => {
      logs.push(message);
    },
    executor: fakeExecutor({
      syncFile: async () => {
        started.resolve();
        await failing.promise;
        throw new Error("db-host exited (code: 0)");
      },
    }),
  });

  service.start();
  await started.promise;
  service.stop();

  const quiescing = service.quiesce(BUDGET_MS);
  failing.resolve();

  assert.equal(
    await quiescing,
    QuiesceOutcome.Drained,
    "a rejected tick has settled; it must not make the lane permanently un-drainable"
  );
  assert.ok(
    (store?.failures.length ?? 0) > 0,
    "the failed upload is recorded on the retry ladder, not dropped"
  );
  assert.equal(
    logs.some((line) => line.includes("transcript task error")),
    false,
    "the drain queue handled this failure itself; runDetached only logs strays"
  );
});

const immediateBudget = {
  setTimeoutFn: ((callback: () => void) => {
    callback();
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout,
  clearTimeoutFn: (() => undefined) as unknown as typeof clearTimeout,
};

test("ISS-4903 (codex review): a user-initiated force-archive is tracked, so quiesce cannot report drained over it", async () => {
  const scheduler = fakeScheduler();
  const revive = deferred();
  const started = deferred();
  const { service, store } = makeService({ scheduler: scheduler.scheduler });
  if (!store) {
    throw new Error("expected makeService to build a fake store");
  }
  store.reviveForForcedSync = () => {
    started.resolve();
    return revive.promise.then(() => 0);
  };

  const forced = service.forceSyncOversized("sess-1", "main");
  await started.promise;

  service.stop();

  assert.equal(
    await service.quiesce(BUDGET_MS, immediateBudget),
    QuiesceOutcome.TimedOut,
    "an in-flight force-archive must be reported, not hidden — shutdown would otherwise close the db-host under its next settle and still call itself clean"
  );

  revive.resolve();
  await forced;
  await flush();

  assert.equal(
    await service.quiesce(BUDGET_MS),
    QuiesceOutcome.Drained,
    "and once it finishes the lane drains — the tracker is self-pruning, so a force-archive never wedges shutdown"
  );
});
