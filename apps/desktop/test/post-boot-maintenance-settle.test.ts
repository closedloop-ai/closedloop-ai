import assert from "node:assert/strict";
import { test } from "vitest";
import { attachPostBootMaintenanceSettle } from "../src/main/lifecycle/post-boot-maintenance-settle.js";

test("fires the readiness signal when maintenance resolves for the active generation", async () => {
  const settled: number[] = [];
  const errors: unknown[] = [];
  let finallyCount = 0;

  await attachPostBootMaintenanceSettle(Promise.resolve(), 1, {
    isActive: (gen) => gen === 1,
    onSettleActive: (gen) => settled.push(gen),
    logError: (e) => errors.push(e),
    onFinally: () => {
      finallyCount++;
    },
  });

  assert.deepEqual(settled, [1]);
  assert.equal(errors.length, 0);
  assert.equal(finallyCount, 1);
});

test("STILL fires the readiness signal when maintenance rejects (throbber clears)", async () => {
  const settled: number[] = [];
  const errors: unknown[] = [];
  let finallyCount = 0;
  const failure = new Error("post-boot maintenance boom");

  await attachPostBootMaintenanceSettle(Promise.reject(failure), 7, {
    isActive: (gen) => gen === 7,
    onSettleActive: (gen) => settled.push(gen),
    logError: (e) => errors.push(e),
    onFinally: () => {
      finallyCount++;
    },
  });

  assert.deepEqual(settled, [7], "active generation settles despite rejection");
  assert.deepEqual(errors, [failure], "the failure is logged, not swallowed");
  assert.equal(finallyCount, 1, "finalizer always runs");
});

test("does NOT fire for a superseded generation on success", async () => {
  const settled: number[] = [];
  let finallyCount = 0;

  await attachPostBootMaintenanceSettle(Promise.resolve(), 2, {
    isActive: () => false,
    onSettleActive: (gen) => settled.push(gen),
    logError: () => undefined,
    onFinally: () => {
      finallyCount++;
    },
  });

  assert.deepEqual(
    settled,
    [],
    "superseded generation must not fire the signal"
  );
  assert.equal(finallyCount, 1, "finalizer still runs for a superseded run");
});

test("does NOT fire for a superseded generation on rejection, but still logs and finalizes", async () => {
  const settled: number[] = [];
  const errors: unknown[] = [];
  let finallyCount = 0;
  const failure = new Error("superseded boom");

  await attachPostBootMaintenanceSettle(Promise.reject(failure), 3, {
    isActive: () => false,
    onSettleActive: (gen) => settled.push(gen),
    logError: (e) => errors.push(e),
    onFinally: () => {
      finallyCount++;
    },
  });

  assert.deepEqual(
    settled,
    [],
    "superseded generation must not fire the signal"
  );
  assert.deepEqual(errors, [failure], "failure is still logged");
  assert.equal(finallyCount, 1, "finalizer still runs");
});

test("resolves without rejecting even when maintenance rejects (no unhandled rejection)", async () => {
  await assert.doesNotReject(() =>
    attachPostBootMaintenanceSettle(Promise.reject(new Error("x")), 1, {
      isActive: () => true,
      onSettleActive: () => undefined,
      logError: () => undefined,
      onFinally: () => undefined,
    })
  );
});
