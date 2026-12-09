import assert from "node:assert/strict";
import { afterAll, beforeAll, describe, test } from "vitest";
import type { createAgentDashboardDbHostLifecycle as CreateLifecycle } from "../src/main/dashboard/agent-dashboard-db-host-lifecycle.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
  type DbHostUserIdentity,
} from "../src/main/database/db-host/db-host-protocol.js";
import { createSessionOwnerClaimTracker } from "../src/main/database/db-host/session-owner-claim-tracker.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";

const SIGNED_IN: DbHostUserIdentity = {
  userId: "u-marisol",
  organizationId: "org-closedloop",
};
const LIFECYCLE_BOOT_TIMEOUT_MS = 60_000;
const WAIT_POLL_INTERVAL_MS = 25;

async function drainMicrotasks(turns = 50): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}

describe("ISS-6168 db-host owner-claim retry policy", () => {
  test("a rejected claim stays retry-eligible for the same identity", async () => {
    const attempts: DbHostUserIdentity[] = [];
    const logs: string[] = [];
    let failNext = true;
    const tracker = createSessionOwnerClaimTracker({
      claim: (identity) => {
        attempts.push(identity);
        if (failNext) {
          failNext = false;
          return Promise.reject(new Error("write queue evicted the claim"));
        }
        return Promise.resolve({ claimed: 3 });
      },
      log: (message) => logs.push(message),
    });

    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(attempts.length, 1);
    assert.ok(
      logs.some((line) => line.includes("claim failed")),
      "the failure must be reported through the worker log channel, not swallowed"
    );

    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(attempts.length, 2, "the same identity must be retried");
    assert.ok(
      logs.some((line) => line.includes("attributed 3")),
      "the successful retry reports what it repaired"
    );

    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(attempts.length, 2, "a settled identity is not re-claimed");
  });

  test("a settled-but-skipped claim is not retried, and a different user is", async () => {
    const attempts: DbHostUserIdentity[] = [];
    const tracker = createSessionOwnerClaimTracker({
      claim: (identity) => {
        attempts.push(identity);
        return Promise.resolve({ claimed: 0 });
      },
      log: () => {},
    });

    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(attempts.length, 1, "a skipped claim is still settled");

    tracker.onIdentity({ userId: "u-other", organizationId: "org-other" });
    await drainMicrotasks();
    assert.equal(attempts.length, 2, "a different account is a cache miss");
  });

  test("a signed-out push and a store that is not open yet both stay retry-eligible", async () => {
    const attempts: DbHostUserIdentity[] = [];
    let storeOpen = false;
    const tracker = createSessionOwnerClaimTracker({
      claim: (identity) => {
        attempts.push(identity);
        return storeOpen ? Promise.resolve({ claimed: 1 }) : undefined;
      },
      log: () => {},
    });

    tracker.onIdentity(null);
    tracker.onIdentity({ userId: null, organizationId: "org-closedloop" });
    await drainMicrotasks();
    assert.equal(attempts.length, 0, "there is nothing to stamp yet");

    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(attempts.length, 1, "attempted, but the store was not open");

    storeOpen = true;
    tracker.onIdentity(SIGNED_IN);
    await drainMicrotasks();
    assert.equal(
      attempts.length,
      2,
      "a claim the closed store could not run must not settle the identity"
    );
  });
});

function makeFakeChild() {
  const posted: { kind: string; id?: number; identity?: DbHostUserIdentity }[] =
    [];
  let exitListener: DbHostChildExitListener | undefined;
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "exit") {
        exitListener = args[1];
      } else {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: {
      kind: string;
      id?: number;
      identity?: DbHostUserIdentity;
    }) {
      posted.push(message);
    },
    kill() {},
  };
  return {
    child,
    posted,
    exit(code: number | null) {
      exitListener?.(code);
    },
    ready() {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
    },
  };
}

function runtimeOptions(
  userDataPath: string,
  getUserIdentity: () => DbHostUserIdentity,
  identityListeners: Set<() => void>
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender: () => false,
    userDataPath,
    getUserIdentity,
    subscribeUserIdentityChanged: (listener: () => void) => {
      identityListeners.add(listener);
      return () => {
        identityListeners.delete(listener);
      };
    },
  } as unknown as AgentDashboardDesignSystemRuntimeOptions;
}

describe("ISS-6168 db-host lifecycle identity push (behavioral)", () => {
  let electronMock: ElectronModuleMock;
  let createLifecycle: typeof CreateLifecycle;

  beforeAll(async () => {
    electronMock = registerElectronModuleMock();
    ({ createAgentDashboardDbHostLifecycle: createLifecycle } = await import(
      "../src/main/dashboard/agent-dashboard-db-host-lifecycle.js"
    ));
  });

  afterAll(() => {
    electronMock.deregister();
  });

  test("an identity that resolves after the store opened is pushed to the db host", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    let resolved: DbHostUserIdentity = null;
    const identityListeners = new Set<() => void>();
    const fake = makeFakeChild();
    const lifecycle = createLifecycle({
      options: runtimeOptions(
        "/tmp/iss-6168-identity-push",
        () => resolved,
        identityListeners
      ),
      log: () => {},
      getPackScanCoordinator: () => null,
      fork: () => fake.child,
    });
    try {
      while (fake.posted.length === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const init = fake.posted.find((m) => m.kind === DbHostRequestKind.Init) as
        | { identity?: DbHostUserIdentity }
        | undefined;
      assert.equal(
        init?.identity ?? null,
        null,
        "the cold-start snapshot is null — the whole reason the push exists"
      );
      fake.ready();
      await lifecycle.ready;

      resolved = SIGNED_IN;
      for (const listener of identityListeners) {
        listener();
      }
      const pushed = await waitFor(() =>
        fake.posted.find((m) => m.kind === DbHostRequestKind.SetUserIdentity)
      );
      assert.deepEqual(pushed?.identity, SIGNED_IN);
    } finally {
      lifecycle.beginClosing();
      await lifecycle.close().catch(() => undefined);
    }
  });

  test("no identity is pushed while the provider keeps answering null", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const identityListeners = new Set<() => void>();
    const fake = makeFakeChild();
    const lifecycle = createLifecycle({
      options: runtimeOptions(
        "/tmp/iss-6168-identity-null",
        () => null,
        identityListeners
      ),
      log: () => {},
      getPackScanCoordinator: () => null,
      fork: () => fake.child,
    });
    try {
      while (fake.posted.length === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      fake.ready();
      await lifecycle.ready;
      for (let announcement = 0; announcement < 10; announcement++) {
        for (const listener of identityListeners) {
          listener();
        }
      }
      await drainMicrotasks();
      assert.equal(
        fake.posted.filter((m) => m.kind === DbHostRequestKind.SetUserIdentity)
          .length,
        0,
        "a signed-out install must never be told it has an owner"
      );
    } finally {
      lifecycle.beginClosing();
      await lifecycle.close().catch(() => undefined);
    }
  });
});

async function waitFor<T>(
  read: () => T | undefined,
  budgetMs = 5000
): Promise<T | undefined> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_INTERVAL_MS));
  }
  return undefined;
}
