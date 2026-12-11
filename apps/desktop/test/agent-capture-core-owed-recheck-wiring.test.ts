/**
 * @file agent-capture-core-owed-recheck-wiring.test.ts
 * @description ISS-14772: the capture core's wiring of the owed live-capture
 * recheck, on a real core booted under plain Node (the harness of
 * `agent-capture-core-node-boot.test.ts`). The core builds one recheck, hands
 * that same instance to post-boot maintenance (whose settle arms it), and
 * cancelling collector maintenance cancels its timer. The recheck reads the
 * agent database post-boot maintenance gets, and its rerun is the core's one
 * queued maintenance rerun, the one parse-policy flips also run. The
 * recheck's own behavior is `owed-live-capture-recheck.test.ts`.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, test, vi } from "vitest";
import {
  type AgentCaptureCore,
  createAgentCaptureCore,
} from "../src/main/dashboard/agent-capture-core.js";
import type * as RecheckModule from "../src/main/dashboard/owed-live-capture-recheck.js";
import type * as PostBootMaintenanceModule from "../src/main/dashboard/post-boot-maintenance.js";
import type * as ParsePolicyResolverModule from "../src/main/parse-policy/parse-policy-resolver.js";
import { installCaptureCoreNodeBootEnv } from "./helpers/capture-core-node-boot-env.js";
import { forkSourceWorker } from "./helpers/node-utility-process-test-fork.js";

const seams = vi.hoisted(() => {
  const rechecks: { cancel: ReturnType<typeof vi.fn> }[] = [];
  /** `deps.owedLiveCaptureRecheck` as the core handed it to post-boot maintenance. */
  const postBootRechecks: unknown[] = [];
  /** The deps the core built the recheck with. */
  const recheckDeps: { db: unknown; rerun: unknown }[] = [];
  /** `deps.agentDatabase` as the core handed it to post-boot maintenance. */
  const postBootDatabases: unknown[] = [];
  /** Every listener the core subscribed to parse-policy flips. */
  const flipListeners: unknown[] = [];
  return {
    rechecks,
    postBootRechecks,
    recheckDeps,
    postBootDatabases,
    flipListeners,
  };
});

vi.mock(
  "../src/main/parse-policy/parse-policy-resolver.js",
  async (importOriginal) => {
    const actual = await importOriginal<typeof ParsePolicyResolverModule>();
    return {
      ...actual,
      subscribeParsePolicyFlips: (
        listener: Parameters<typeof actual.subscribeParsePolicyFlips>[0]
      ) => {
        seams.flipListeners.push(listener);
        return actual.subscribeParsePolicyFlips(listener);
      },
    };
  }
);

vi.mock(
  "../src/main/dashboard/post-boot-maintenance.js",
  async (importOriginal) => {
    const actual = await importOriginal<typeof PostBootMaintenanceModule>();
    return {
      ...actual,
      createPostBootMaintenance: (
        deps: Parameters<typeof actual.createPostBootMaintenance>[0]
      ) => {
        seams.postBootRechecks.push(deps.owedLiveCaptureRecheck);
        seams.postBootDatabases.push(deps.agentDatabase);
        return actual.createPostBootMaintenance(deps);
      },
    };
  }
);

vi.mock(
  "../src/main/dashboard/owed-live-capture-recheck.js",
  async (importOriginal) => {
    const actual = await importOriginal<typeof RecheckModule>();
    return {
      ...actual,
      createOwedLiveCaptureRecheck: (
        deps: Parameters<typeof actual.createOwedLiveCaptureRecheck>[0]
      ) => {
        seams.recheckDeps.push({ db: deps.db, rerun: deps.rerun });
        const real = actual.createOwedLiveCaptureRecheck(deps);
        const spied = {
          ...real,
          cancel: vi.fn(real.cancel),
        };
        seams.rechecks.push(spied);
        return spied;
      },
    };
  }
);

const BOOT_TIMEOUT_MS = 120_000;

const ROOT = mkdtempSync(path.join(tmpdir(), "iss14772-owed-recheck-wire-"));
let restoreEnv: () => void = () => undefined;

beforeAll(() => {
  restoreEnv = installCaptureCoreNodeBootEnv(ROOT);
});

afterAll(() => {
  restoreEnv();
  rmSync(ROOT, { recursive: true, force: true });
});

describe("ISS-14772 owed live-capture recheck wiring in the capture core", () => {
  test(
    "PLN-2317 AC-1 the core hands its one recheck to post-boot maintenance, and stopping collector maintenance cancels it",
    async () => {
      const core: AgentCaptureCore = await createAgentCaptureCore(
        {
          getWindow: () => null,
          onTerminalFailure: vi.fn(),
          setAgentMonitorRuntimeStatus: vi.fn(),
        },
        {
          userDataPath: path.join(ROOT, "user-data"),
          isPackaged: false,
          forkUtilityProcess: (modulePath, args, options) =>
            forkSourceWorker(modulePath, args, options),
        }
      );
      let closed = false;
      try {
        assert.equal(seams.rechecks.length, 1, "the core builds one recheck");
        const [recheck] = seams.rechecks;
        assert.equal(seams.postBootRechecks.length, 1);
        assert.equal(
          seams.postBootRechecks[0],
          recheck,
          "post-boot maintenance settles into the recheck the core built"
        );
        const [deps] = seams.recheckDeps;
        assert.equal(seams.postBootDatabases.length, 1);
        assert.equal(
          deps?.db,
          seams.postBootDatabases[0],
          "the recheck reads the agent database post-boot maintenance gets"
        );
        assert.ok(
          seams.flipListeners.includes(deps?.rerun),
          "the recheck's rerun is the core's queued maintenance rerun"
        );

        assert.equal(recheck?.cancel.mock.calls.length, 0);
        await core.stop();
        assert.ok(
          (recheck?.cancel.mock.calls.length ?? 0) >= 1,
          "stopping collector maintenance cancels the owed recheck"
        );

        core.beginClosing();
        await core.close();
        closed = true;
      } finally {
        if (!closed) {
          core.beginClosing();
          await core.close();
        }
      }
    },
    BOOT_TIMEOUT_MS
  );
});
