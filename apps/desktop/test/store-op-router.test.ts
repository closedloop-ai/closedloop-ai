import assert from "node:assert/strict";
import { test } from "vitest";
import {
  RoutedStoreOp,
  routeStoreOp,
} from "../src/main/dashboard/store-op-router.js";

type Recorder = {
  forwarded: { name: string; args: unknown[] }[];
  packScanRuns: number;
};

function harness(overrides: { packScan?: boolean } = {}) {
  const recorder: Recorder = { forwarded: [], packScanRuns: 0 };
  const deps = {
    packScanCoordinator:
      overrides.packScan === false
        ? null
        : {
            run: () => {
              recorder.packScanRuns += 1;
              return Promise.resolve();
            },
            stop: () => {},
          },
    rawStoreOp: (name: string, args: unknown[] = []) => {
      recorder.forwarded.push({ name, args });
      return Promise.resolve("forwarded");
    },
  };
  return { recorder, deps };
}

test("packScanner.run routes to the pack-scan coordinator", async () => {
  const { recorder, deps } = harness();

  await routeStoreOp(RoutedStoreOp.PackScannerRun, [], deps);

  assert.equal(recorder.packScanRuns, 1);
  assert.deepEqual(recorder.forwarded, []);
});

test("a null coordinator forwards to the db-host (golden mode / pre-construction)", async () => {
  const { recorder, deps } = harness({ packScan: false });

  await routeStoreOp(RoutedStoreOp.PackScannerRun, [], deps);

  assert.deepEqual(
    recorder.forwarded.map((f) => f.name),
    [RoutedStoreOp.PackScannerRun]
  );
});

test("every other op forwards unchanged, args included", async () => {
  const { recorder, deps } = harness();

  const result = await routeStoreOp(
    "packScanner.applyDefinitions",
    [["a"], { homeDir: "/h", userScopeRoots: [] }],
    deps
  );

  assert.equal(result, "forwarded");
  assert.equal(recorder.packScanRuns, 0);
  assert.deepEqual(recorder.forwarded, [
    {
      name: "packScanner.applyDefinitions",
      args: [["a"], { homeDir: "/h", userScopeRoots: [] }],
    },
  ]);
});

test("the coordinator's own fallback op is NOT re-intercepted", async () => {
  const { recorder, deps } = harness();

  await routeStoreOp("packScanner.collectDefinitions", [], deps);

  assert.equal(recorder.packScanRuns, 0);
  assert.deepEqual(
    recorder.forwarded.map((f) => f.name),
    ["packScanner.collectDefinitions"]
  );
});
