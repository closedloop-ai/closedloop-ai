import assert from "node:assert/strict";
import { afterEach, describe, test } from "vitest";
import {
  captureAgentSessionSyncCapabilities,
  logTokenEventOwnerGate,
} from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import type { AgentSessionSyncServiceOptions } from "../src/main/agent-sync/agent-session-sync-service-options.js";
import { createPostBootMaintenance } from "../src/main/dashboard/post-boot-maintenance.js";
import { DB_HOST_EXIT_MAX_ATTEMPTS } from "../src/main/database/db-host/db-host-exit-redrive.js";
import { setEffectiveParsePolicy } from "../src/main/parse-policy/effective-parse-policy.js";
import { PARSE_POLICY_BASE } from "../src/main/parse-policy/parse-policy.js";
import { createParsePolicyController } from "../src/main/parse-policy/parse-policy-resolver.js";

const SERVER_ACCEPTS_OWNERS: AgentSessionSyncServiceOptions = {
  isHttpReady: () => true,
  isSyncTokenEventOwnerSupported: () => true,
  sendBatch: () => Promise.resolve({ accepted: true }),
};

const REBUILD_FAILURE = "rebuild failed";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  setEffectiveParsePolicy(PARSE_POLICY_BASE);
});

function ownersSent(): boolean {
  return captureAgentSessionSyncCapabilities(SERVER_ACCEPTS_OWNERS)
    .tokenEventOwner;
}

function policyFlag(persisted: boolean) {
  let verdict: boolean | undefined;
  let notify: (() => void) | null = null;
  const controller = createParsePolicyController({
    readPersisted: () => (persisted ? "org-1" : null),
    persist: () => undefined,
    readOrganization: () => "org-1",
    readVerdict: () => verdict,
    subscribe: (listener) => {
      notify = listener;
      return () => {
        notify = null;
      };
    },
    onFlip: () => undefined,
    holdMs: 0,
  });
  controller.start();
  cleanups.push(() => controller.dispose());
  return (next: boolean) => {
    verdict = next;
    notify?.();
  };
}

function maintenance(
  options: {
    failRebuild?: () => boolean;
    retryFailedRebuild?: () => void;
    owedLiveCaptureRecheck?: {
      afterRebuild: () => void;
      afterFailedRebuild: () => void;
    };
    cancelAtHandOff?: boolean;
    log?: (message: string) => void;
  } = {}
) {
  let release = (): void => undefined;
  const listed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = (): void => undefined;
  const listing = new Promise<void>((resolve) => {
    started = resolve;
  });
  let active = true;
  const agentDatabase = {
    listStaleRevisionSessions: async () => {
      started();
      await listed;
      if (options.failRebuild?.()) {
        throw new Error(REBUILD_FAILURE);
      }
      return [];
    },
    sessions: { invalidateHistoricalDetails: () => undefined },
  };
  const chain = createPostBootMaintenance({
    agentDatabase: agentDatabase as never,
    cooperativeDelay: () => Promise.resolve(),
    getCollectors: () => [],
    getHistoricalParseRunner: () => null,
    getWindow: () => null,
    invokeStoreOp: () => Promise.resolve(undefined),
    isDbHostUnderMemoryPressure: () => false,
    isMaintenanceActive: () => active,
    log: options.log ?? (() => undefined),
    resolveComputeTargetId: () => {
      if (options.cancelAtHandOff) {
        active = false;
      }
      return null;
    },
    setMaintenancePhase: () => undefined,
    ...(options.retryFailedRebuild
      ? { retryFailedRebuild: options.retryFailedRebuild }
      : {}),
    ...(options.owedLiveCaptureRecheck
      ? { owedLiveCaptureRecheck: options.owedLiveCaptureRecheck }
      : {}),
  });
  return {
    run: () => chain.runPostBootMaintenance(1),
    listing,
    release,
  };
}

async function completedRebuild(): Promise<void> {
  const pass = maintenance();
  const done = pass.run();
  pass.release();
  await done;
}

describe("the owner capability after a flip to on", () => {
  test("a boot under a persisted on verdict waits for the boot's rebuild", async () => {
    policyFlag(true);
    assert.equal(ownersSent(), false);
    await completedRebuild();
    assert.equal(ownersSent(), true);
  });

  test("stays off from the flip until that flip's rebuild completes", async () => {
    const answer = policyFlag(false);
    answer(true);
    assert.equal(ownersSent(), false, "off-era NULL owners are not sent");

    await completedRebuild();
    assert.equal(ownersSent(), true);
  });

  test("a rebuild that began before the latest flip does not arm it", async () => {
    const answer = policyFlag(true);
    const pass = maintenance();
    const done = pass.run();
    await pass.listing;
    answer(false);
    answer(true);
    pass.release();
    await done;
    assert.equal(ownersSent(), false, "part of it may have run under off");

    await completedRebuild();
    assert.equal(ownersSent(), true);
  });

  test("a failed rebuild does not arm it", async () => {
    const answer = policyFlag(false);
    answer(true);
    const pass = maintenance({ failRebuild: () => true });
    const done = pass.run();
    pass.release();
    await done;
    assert.equal(ownersSent(), false);
  });

  test("a flip off and back on disarms it until the next rebuild", async () => {
    const answer = policyFlag(true);
    await completedRebuild();
    assert.equal(ownersSent(), true);

    answer(false);
    answer(true);
    assert.equal(ownersSent(), false);
    await completedRebuild();
    assert.equal(ownersSent(), true);
  });

  test("a failed rebuild re-arms a pass, at most DB_HOST_EXIT_MAX_ATTEMPTS in a row", async () => {
    const answer = policyFlag(false);
    answer(true);
    let failing = true;
    let reArms = 0;
    const pass = maintenance({
      failRebuild: () => failing,
      retryFailedRebuild: () => {
        reArms += 1;
      },
    });
    pass.release();
    for (let attempt = 0; attempt <= DB_HOST_EXIT_MAX_ATTEMPTS; attempt += 1) {
      await pass.run();
    }
    assert.equal(reArms, DB_HOST_EXIT_MAX_ATTEMPTS - 1);
    assert.equal(ownersSent(), false);

    failing = false;
    await pass.run();
    assert.equal(ownersSent(), true);
    answer(false);
    answer(true);
    failing = true;
    await pass.run();
    assert.equal(
      reArms,
      DB_HOST_EXIT_MAX_ATTEMPTS,
      "a completed rebuild resets the bound"
    );
  });

  test("a flip starts a new period with the whole bound to spend", async () => {
    const answer = policyFlag(false);
    answer(true);
    let reArms = 0;
    const logs: string[] = [];
    const pass = maintenance({
      failRebuild: () => true,
      retryFailedRebuild: () => {
        reArms += 1;
      },
      log: (message) => {
        logs.push(message);
      },
    });
    pass.release();
    for (let attempt = 0; attempt < DB_HOST_EXIT_MAX_ATTEMPTS; attempt += 1) {
      await pass.run();
    }
    assert.equal(reArms, DB_HOST_EXIT_MAX_ATTEMPTS - 1);

    answer(false);
    answer(true);
    await pass.run();
    assert.equal(
      reArms,
      DB_HOST_EXIT_MAX_ATTEMPTS,
      "the new on period re-arms"
    );
    assert.equal(
      logs.filter((line) => line.startsWith("attribution owners gate:")).at(-1),
      `attribution owners gate: closed (data-revision rebuild failed 1/${DB_HOST_EXIT_MAX_ATTEMPTS}: ${REBUILD_FAILURE}; re-arming)`
    );
  });

  test("a failed rebuild under the base policy re-arms nothing", async () => {
    const answer = policyFlag(true);
    answer(false);
    let reArms = 0;
    const pass = maintenance({
      failRebuild: () => true,
      retryFailedRebuild: () => {
        reArms += 1;
      },
    });
    pass.release();
    await pass.run();
    assert.equal(reArms, 0, "no rebuild can turn evidence on under base");
  });

  test("a failed rebuild with owners already derived re-arms nothing", async () => {
    policyFlag(true);
    await completedRebuild();
    assert.equal(ownersSent(), true);
    let reArms = 0;
    const pass = maintenance({
      failRebuild: () => true,
      retryFailedRebuild: () => {
        reArms += 1;
      },
    });
    pass.release();
    await pass.run();
    assert.equal(reArms, 0);
  });

  test("a failed rebuild in a pass cancelled during its hand-off re-arms nothing", async () => {
    const answer = policyFlag(false);
    answer(true);
    let reArms = 0;
    const pass = maintenance({
      failRebuild: () => true,
      cancelAtHandOff: true,
      retryFailedRebuild: () => {
        reArms += 1;
      },
    });
    pass.release();
    await pass.run();
    assert.equal(reArms, 0);
  });

  test("ISS-14772 past the bound a failed rebuild hands its parked rows to the owed live-capture recheck instead of stopping", async () => {
    const answer = policyFlag(false);
    answer(true);
    let failing = true;
    let reArms = 0;
    const recheck = { completed: 0, failedHandOffs: 0 };
    const pass = maintenance({
      failRebuild: () => failing,
      retryFailedRebuild: () => {
        reArms += 1;
      },
      owedLiveCaptureRecheck: {
        afterRebuild: () => {
          recheck.completed += 1;
        },
        afterFailedRebuild: () => {
          recheck.failedHandOffs += 1;
        },
      },
    });
    pass.release();
    for (let attempt = 1; attempt < DB_HOST_EXIT_MAX_ATTEMPTS; attempt += 1) {
      await pass.run();
    }
    assert.equal(reArms, DB_HOST_EXIT_MAX_ATTEMPTS - 1);
    assert.equal(
      recheck.failedHandOffs,
      0,
      "a re-armed failure hands off nothing"
    );

    await pass.run();
    assert.equal(reArms, DB_HOST_EXIT_MAX_ATTEMPTS - 1, "the bound holds");
    assert.equal(recheck.failedHandOffs, 1, "the give-up hands off once");

    failing = false;
    await pass.run();
    assert.deepEqual(recheck, { completed: 1, failedHandOffs: 1 });
  });

  test("ISS-14772 a failed rebuild that re-arms nothing still hands off to the owed live-capture recheck", async () => {
    const answer = policyFlag(true);
    answer(false);
    let failedHandOffs = 0;
    const pass = maintenance({
      failRebuild: () => true,
      retryFailedRebuild: () => undefined,
      owedLiveCaptureRecheck: {
        afterRebuild: () => undefined,
        afterFailedRebuild: () => {
          failedHandOffs += 1;
        },
      },
    });
    pass.release();
    await pass.run();
    assert.equal(failedHandOffs, 1);
  });

  test("ISS-14772 a failed rebuild in a cancelled pass hands nothing to the owed live-capture recheck", async () => {
    const answer = policyFlag(false);
    answer(true);
    let handOffs = 0;
    const pass = maintenance({
      failRebuild: () => true,
      cancelAtHandOff: true,
      owedLiveCaptureRecheck: {
        afterRebuild: () => {
          handOffs += 1;
        },
        afterFailedRebuild: () => {
          handOffs += 1;
        },
      },
    });
    pass.release();
    await pass.run();
    assert.equal(handOffs, 0);
  });

  test("logs the gate closed at boot, closed on a failed rebuild with its reason, and open on derive", async () => {
    const answer = policyFlag(false);
    answer(true);
    const logs: string[] = [];
    const log = (message: string): void => {
      logs.push(message);
    };
    cleanups.push(logTokenEventOwnerGate(SERVER_ACCEPTS_OWNERS, log));
    let failing = true;
    const pass = maintenance({ failRebuild: () => failing, log });
    pass.release();
    await pass.run();
    failing = false;
    await pass.run();

    assert.deepEqual(
      logs.filter((line) => line.startsWith("attribution owners gate:")),
      [
        "attribution owners gate: closed (boot; server accepts owners: yes, attribution policy: on, owners derived: no)",
        `attribution owners gate: closed (data-revision rebuild failed 1/${DB_HOST_EXIT_MAX_ATTEMPTS}: ${REBUILD_FAILURE}; re-arming)`,
        "attribution owners gate: open (data-revision rebuild completed; server accepts owners: yes, attribution policy: on, owners derived: yes)",
      ]
    );
  });

  test("logs the gate closed on derive while the server or the policy keeps owners unsent", async () => {
    const answer = policyFlag(true);
    answer(false);
    answer(true);
    const refused: string[] = [];
    cleanups.push(
      logTokenEventOwnerGate(
        {
          ...SERVER_ACCEPTS_OWNERS,
          isSyncTokenEventOwnerSupported: () => false,
        },
        (message) => {
          refused.push(message);
        }
      )
    );
    await completedRebuild();

    answer(false);
    const base: string[] = [];
    cleanups.push(
      logTokenEventOwnerGate(SERVER_ACCEPTS_OWNERS, (message) => {
        base.push(message);
      })
    );
    await completedRebuild();

    assert.deepEqual(refused, [
      "attribution owners gate: closed (boot; server accepts owners: no, attribution policy: on, owners derived: no)",
      "attribution owners gate: closed (data-revision rebuild completed; server accepts owners: no, attribution policy: on, owners derived: yes)",
      "attribution owners gate: closed (data-revision rebuild completed; server accepts owners: no, attribution policy: off, owners derived: yes)",
    ]);
    assert.deepEqual(base, [
      "attribution owners gate: closed (boot; server accepts owners: yes, attribution policy: off, owners derived: no)",
      "attribution owners gate: closed (data-revision rebuild completed; server accepts owners: yes, attribution policy: off, owners derived: yes)",
    ]);
  });
});
