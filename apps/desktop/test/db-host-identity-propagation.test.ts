import assert from "node:assert/strict";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  test,
} from "vitest";
import type { createAgentDashboardDbHostLifecycle as CreateLifecycle } from "../src/main/dashboard/agent-dashboard-db-host-lifecycle.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostUserIdentity } from "../src/main/database/db-host/db-host-protocol.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type {
  DbHostChildExitListener,
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const LIFECYCLE_BOOT_TIMEOUT_MS = 30_000;
const WAIT_TIMEOUT_MS = 20_000;

const ALICE: DbHostUserIdentity = {
  userId: "user_alice",
  organizationId: "org_one",
};
const ALICE_IN_OTHER_ORG: DbHostUserIdentity = {
  userId: "user_alice",
  organizationId: "org_two",
};

type PostedMessage = {
  kind: string;
  id?: number;
  identity?: DbHostUserIdentity;
  options?: { identity?: DbHostUserIdentity };
};

async function waitFor(label: string, predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error(
        `timed out after ${WAIT_TIMEOUT_MS}ms waiting for ${label}`
      );
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function makeFakeChild() {
  const posted: PostedMessage[] = [];
  let messageListener: DbHostChildMessageListener | undefined;
  let exitListener: DbHostChildExitListener | undefined;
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
    postMessage(message: PostedMessage) {
      posted.push(message);
    },
    kill() {},
  };
  return {
    child,
    posted,
    identityPushes(): DbHostUserIdentity[] {
      return posted
        .filter((m) => m.kind === DbHostRequestKind.SetUserIdentity)
        .map((m) => m.identity ?? null);
    },
    initIdentity(): DbHostUserIdentity | undefined {
      return posted.find((m) => m.kind === DbHostRequestKind.Init)?.options
        ?.identity;
    },
    ready() {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
    },
    acknowledgeClose() {
      const closeId = posted.find(
        (m) => m.kind === DbHostRequestKind.Close
      )?.id;
      if (closeId !== undefined) {
        messageListener?.({
          kind: DbHostResponseKind.Result,
          id: closeId,
          ok: true,
        });
      }
    },
    exit(code: number | null) {
      exitListener?.(code);
    },
  };
}

function makeIdentitySource(initial: DbHostUserIdentity) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getUserIdentity: () => current,
    subscribeUserIdentityChanged: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    change(next: DbHostUserIdentity) {
      current = next;
      for (const listener of listeners) {
        listener();
      }
    },
    changeSilently(next: DbHostUserIdentity) {
      current = next;
    },
    announce() {
      for (const listener of listeners) {
        listener();
      }
    },
    listenerCount: () => listeners.size,
  };
}

function runtimeOptions(
  userDataPath: string,
  identitySource: ReturnType<typeof makeIdentitySource>
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender: () => false,
    userDataPath,
    getUserIdentity: identitySource.getUserIdentity,
    subscribeUserIdentityChanged: identitySource.subscribeUserIdentityChanged,
  } as unknown as AgentDashboardDesignSystemRuntimeOptions;
}

async function startLifecycle(
  createAgentDashboardDbHostLifecycle: typeof CreateLifecycle,
  userDataPath: string,
  initialIdentity: DbHostUserIdentity
) {
  const identity = makeIdentitySource(initialIdentity);
  const children = [makeFakeChild(), makeFakeChild()];
  const child = children[0];
  let spawnCount = 0;
  const lifecycle = createAgentDashboardDbHostLifecycle({
    options: runtimeOptions(userDataPath, identity),
    log: () => undefined,
    getPackScanCoordinator: () => null,
    fork: () => children[Math.min(spawnCount++, children.length - 1)].child,
  });

  await waitFor("the db host to post Init", () => child.posted.length > 0);
  child.ready();
  await lifecycle.ready;

  const bootPushes = child.identityPushes().length;

  return {
    lifecycle,
    child,
    children,
    identity,
    pushesAfterBoot: () => child.identityPushes().slice(bootPushes),
  };
}

describe("db-host user identity propagation (ISS-6243)", () => {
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

  test("an identity resolved after a cold start reaches the child", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const { child, identity, pushesAfterBoot } = await startLifecycle(
      createLifecycle,
      "/tmp/iss-6243-cold-start",
      null
    );
    assert.equal(
      child.initIdentity(),
      null,
      "the Init snapshot is null on a cold start — that is the premise"
    );
    assert.deepEqual(
      pushesAfterBoot(),
      [],
      "nothing is pushed while the identity is genuinely unknown"
    );

    identity.change(ALICE);

    assert.deepEqual(
      pushesAfterBoot(),
      [ALICE],
      "the resolved identity must reach the child, or every session it writes stamps a null owner"
    );
  });

  test("an unchanged identity is not re-pushed", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const { identity, pushesAfterBoot } = await startLifecycle(
      createLifecycle,
      "/tmp/iss-6243-unchanged",
      ALICE
    );
    assert.deepEqual(
      pushesAfterBoot(),
      [],
      "the Init snapshot already carried this identity"
    );

    identity.announce();
    identity.announce();

    assert.deepEqual(
      pushesAfterBoot(),
      [],
      "a notification that does not change the pair must produce no traffic"
    );
  });

  test("signing out pushes null rather than leaving the previous user in place", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const { identity, pushesAfterBoot } = await startLifecycle(
      createLifecycle,
      "/tmp/iss-6243-sign-out",
      ALICE
    );

    identity.change(null);

    assert.deepEqual(
      pushesAfterBoot(),
      [null],
      "a stale identity is worse than none — it attributes sessions to the wrong person"
    );
  });

  test("an org switch is a change even when the user id is identical", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const { identity, pushesAfterBoot } = await startLifecycle(
      createLifecycle,
      "/tmp/iss-6243-org-switch",
      ALICE
    );

    identity.change(ALICE_IN_OTHER_ORG);

    assert.deepEqual(
      pushesAfterBoot(),
      [ALICE_IN_OTHER_ORG],
      "the identity is the (userId, organizationId) PAIR, not the user id"
    );
  });

  test("closing releases the subscription and stops publishing", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const { lifecycle, child, identity, pushesAfterBoot } =
      await startLifecycle(createLifecycle, "/tmp/iss-6243-teardown", ALICE);
    assert.equal(identity.listenerCount(), 1);

    const closing = lifecycle.close();
    await waitFor("the db host to post Close", () =>
      child.posted.some((m) => m.kind === DbHostRequestKind.Close)
    );
    child.acknowledgeClose();
    await closing;

    assert.equal(
      identity.listenerCount(),
      0,
      "the identity subscription must not outlive the db host it feeds"
    );

    identity.change(null);
    assert.deepEqual(
      pushesAfterBoot(),
      [],
      "a sign-out landing after teardown must not push into a closed client"
    );
  });

  describe("across an unexpected child restart", () => {
    beforeEach(() => {
      nodeTestTimers.enable(["setTimeout"]);
    });

    afterEach(() => {
      nodeTestTimers.reset();
    });

    test("a replacement child does not resurrect a signed-out identity", {
      timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
    }, async () => {
      const { children, identity } = await startLifecycle(
        createLifecycle,
        "/tmp/iss-6243-restart",
        ALICE
      );
      identity.change(null);

      children[0].exit(1);
      nodeTestTimers.tick(60_000);
      await waitFor(
        "the replacement child to post Init",
        () => children[1].posted.length > 0
      );
      children[1].ready();

      assert.equal(
        children[1].initIdentity(),
        null,
        "the replacement child must come up signed out, not as the previous user"
      );
      assert.deepEqual(
        children[1].identityPushes(),
        [],
        "and nothing may re-assert the retired identity onto it"
      );
    });

    test("a sign-out DURING the restart backoff reaches the replacement child", {
      timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
    }, async () => {
      const { children, identity } = await startLifecycle(
        createLifecycle,
        "/tmp/iss-6243-restart-backoff-signout",
        ALICE
      );

      children[0].exit(1);
      identity.change(null);

      nodeTestTimers.tick(60_000);
      await waitFor(
        "the replacement child to post Init",
        () => children[1].posted.length > 0
      );
      children[1].ready();

      assert.equal(
        children[1].initIdentity(),
        null,
        "the replacement must open signed out, not from the snapshot taken before the sign-out"
      );
      assert.deepEqual(
        children[1].identityPushes(),
        [],
        "and nothing may re-assert the retired identity onto it"
      );
    });
  });

  test("an identity that resolves INSIDE the start-to-ready window still reaches the child", {
    timeout: LIFECYCLE_BOOT_TIMEOUT_MS,
  }, async () => {
    const identity = makeIdentitySource(null);
    const child = makeFakeChild();
    const lifecycle = createLifecycle({
      options: runtimeOptions("/tmp/iss-6243-warm-in-window", identity),
      log: () => undefined,
      getPackScanCoordinator: () => null,
      fork: () => child.child,
    });

    await waitFor("the db host to post Init", () => child.posted.length > 0);
    assert.equal(child.initIdentity(), null, "the child opened signed out");

    identity.changeSilently(ALICE);
    child.ready();
    await lifecycle.ready;

    assert.deepEqual(
      child.identityPushes(),
      [ALICE],
      "the reconcile must measure against what the child OPENED with, not against its own read"
    );
  });

  test("a db host that fails to start releases its identity subscription", async () => {
    const identity = makeIdentitySource(ALICE);
    const lifecycle = createLifecycle({
      options: runtimeOptions("/tmp/iss-6243-start-failure", identity),
      log: () => undefined,
      getPackScanCoordinator: () => null,
      fork: () => {
        throw new Error("fork failed");
      },
    });

    await assert.rejects(lifecycle.ready);

    assert.equal(
      identity.listenerCount(),
      0,
      "a start failure must not leak the subscription for the process lifetime"
    );
  });
});
