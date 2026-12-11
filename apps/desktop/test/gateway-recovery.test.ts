import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type GatewayRecoveryDeps,
  GatewayRecoveryManager,
} from "../src/main/lifecycle/gateway-recovery.js";

type StubGatewayRecoveryDeps = GatewayRecoveryDeps & {
  calls: Record<string, unknown[][]>;
  cloudState: { state: string };
  shuttingDown: boolean;
};

function createStubDeps(
  overrides?: Partial<GatewayRecoveryDeps>
): StubGatewayRecoveryDeps {
  const calls: Record<string, unknown[][]> = {};
  const record = (name: string, ...args: unknown[]) => {
    calls[name] ??= [];
    calls[name].push(args);
  };

  const cloudState = { state: "online" };
  const state: StubGatewayRecoveryDeps = {
    calls,
    cloudState,
    shuttingDown: false,
    probe: async () => {
      record("probe");
      return true;
    },
    restart: async () => {
      record("restart");
    },
    getCloudStatus: () => cloudState,
    refreshTray: (detail?: string) => record("refreshTray", detail),
    log: (level: string, msg: string) => record("log", level, msg),
    isShuttingDown: () => state.shuttingDown,
    ...overrides,
  };
  return state;
}

test("healthy reconnect: probe returns true, tray refreshed, restart NOT called", async () => {
  const deps = createStubDeps();
  const mgr = new GatewayRecoveryManager(deps);

  await mgr.onCloudOnline();

  assert.deepEqual(deps.calls.refreshTray, [[undefined]]);
  assert.ok(!deps.calls.restart, "restart should NOT be called");
  assert.equal(mgr.gatewayHealthy, true);
});

test("failed probe triggers restart", async () => {
  const deps = createStubDeps({
    probe: async () => false,
  });
  const mgr = new GatewayRecoveryManager(deps);

  await mgr.onCloudOnline();

  assert.ok(deps.calls.restart, "restart should be called");
  assert.deepEqual(deps.calls.refreshTray, [[undefined]]);
  assert.equal(mgr.gatewayHealthy, true);
});

test("failed probe + failed restart leaves degraded", async () => {
  const deps = createStubDeps({
    probe: async () => false,
    restart: async () => {
      throw new Error("bind failed");
    },
  });
  const mgr = new GatewayRecoveryManager(deps);

  await mgr.onCloudOnline();

  assert.equal(mgr.gatewayHealthy, false);
  assert.deepEqual(deps.calls.refreshTray, [
    ["Gateway down -- restart failed: bind failed"],
  ]);
});

test("concurrent recovery is deduplicated", async () => {
  let restartCount = 0;
  const deps = createStubDeps({
    restart: async () => {
      restartCount++;
    },
  });
  const mgr = new GatewayRecoveryManager(deps);

  const p1 = mgr.recoverGateway("reason 1");
  const p2 = mgr.recoverGateway("reason 2");
  await Promise.all([p1, p2]);

  assert.equal(restartCount, 1, "restart should only be called once");
});

test("stale epoch cancels reconnect", async () => {
  let probeResolve: (() => void) | null = null;
  const deps = createStubDeps({
    probe: () =>
      new Promise<boolean>((resolve) => {
        probeResolve = () => resolve(true);
      }),
  });
  const mgr = new GatewayRecoveryManager(deps);

  const promise = mgr.onCloudOnline();

  deps.cloudState.state = "degraded";
  probeResolve!();
  await promise;

  assert.equal(
    deps.calls.refreshTray,
    undefined,
    "the tray must not report a healthy reconnect once the cloud went offline during the probe"
  );
});

test("unexpected close during in-flight reconnect probe deduplicates restart", async () => {
  let restartCount = 0;
  let probeResolve: (() => void) | null = null;
  const deps = createStubDeps({
    probe: () =>
      new Promise<boolean>((resolve) => {
        probeResolve = () => resolve(false);
      }),
    restart: async () => {
      restartCount++;
    },
  });
  const mgr = new GatewayRecoveryManager(deps);

  const onlinePromise = mgr.onCloudOnline();

  mgr.onUnexpectedClose();

  probeResolve!();
  await onlinePromise;

  assert.equal(
    restartCount,
    1,
    "restart should only be called once despite concurrent triggers"
  );
});
