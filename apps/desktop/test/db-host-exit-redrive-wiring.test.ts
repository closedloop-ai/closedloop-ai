import assert from "node:assert/strict";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import type {
  Harness,
  HarnessCollector,
  NormalizedSession,
} from "../src/main/collectors/types.js";
import type { WithDb } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import { createDbIpcHandlerWrappers } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import {
  createMaintenanceProgressState,
  type MaintenanceProgressState,
} from "../src/main/dashboard/maintenance-progress-state.js";
import {
  createPostBootMaintenance,
  type PostBootMaintenanceDeps,
} from "../src/main/dashboard/post-boot-maintenance.js";
import { DB_HOST_EXIT_MAX_ATTEMPTS } from "../src/main/database/db-host/db-host-exit-redrive.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";
import { MaintenancePhase } from "../src/shared/maintenance-progress-contract.js";
import { SHARED_AGENT_SESSIONS_IPC_CHANNELS } from "../src/shared/shared-agent-sessions-contract.js";
import { SHARED_BRANCHES_IPC_CHANNELS } from "../src/shared/shared-branches-contract.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";
import {
  fakeCollector,
  makePopulatedSession,
} from "./normalized-session-test-utils.js";

const PROBE_SENTINEL = "iss-5808-redrive-probe";

const STUB_OPTIONS = {
  getWindow: () => null,
  isTrustedSender: () => true,
  onTerminalFailure: () => undefined,
} as unknown as AgentDashboardDesignSystemRuntimeOptions;

const TRUSTED_EVENT = { sender: {} };

let mock: ElectronModuleMock;
let registerLocalDashboardReadIpcHandlers: (deps: { withDb: WithDb }) => void;
let registerSharedSessionAndBranchIpcHandlers: (deps: {
  withDb: WithDb;
  options: AgentDashboardDesignSystemRuntimeOptions;
}) => void;

beforeAll(async () => {
  mock = registerElectronModuleMock();
  const local = await import(
    "../src/main/dashboard/agent-dashboard-local-read-ipc.js"
  );
  registerLocalDashboardReadIpcHandlers =
    local.registerLocalDashboardReadIpcHandlers as typeof registerLocalDashboardReadIpcHandlers;
  const shared = await import(
    "../src/main/dashboard/agent-dashboard-shared-read-ipc.js"
  );
  registerSharedSessionAndBranchIpcHandlers =
    shared.registerSharedSessionAndBranchIpcHandlers as typeof registerSharedSessionAndBranchIpcHandlers;
});

afterAll(() => {
  mock.deregister();
});

afterEach(() => {
  resetElectronModuleStub();
});

function makeProbeDatabase(property: string): {
  agentDatabase: DbHostAgentDatabase;
  touches: () => number;
} {
  let touches = 0;
  const probe = {
    get [property]() {
      touches++;
      if (touches === 1) {
        throw new DbHostExitError(0, true, "db-host exited (code: 0)");
      }
      throw new Error(PROBE_SENTINEL);
    },
  };
  return {
    agentDatabase: probe as unknown as DbHostAgentDatabase,
    touches: () => touches,
  };
}

function makeRealWithDb(agentDatabase: DbHostAgentDatabase): WithDb {
  return createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve(agentDatabase),
    options: STUB_OPTIONS,
  }).withDb;
}

async function settledError(work: unknown): Promise<unknown> {
  return await Promise.resolve(work).then(
    () => null,
    (error: unknown) => error
  );
}

describe("the db-host-exit re-drive is installed on the read IPC channels (ISS-5808)", () => {
  it("re-drives desktop:db:get-insights against the replacement host", async () => {
    const { agentDatabase, touches } = makeProbeDatabase("dashboard");
    registerLocalDashboardReadIpcHandlers({
      withDb: makeRealWithDb(agentDatabase),
    });

    const error = await settledError(
      registeredInvokeHandler("desktop:db:get-insights")(
        TRUSTED_EVENT,
        "delivery",
        "7d"
      )
    );

    assert.match(String(error), new RegExp(PROBE_SENTINEL));
    assert.equal(
      touches(),
      2,
      "the handler must retry the read against the replacement child"
    );
  });

  it("does NOT re-drive a channel that never opted in", async () => {
    const { agentDatabase, touches } = makeProbeDatabase("dashboard");
    registerLocalDashboardReadIpcHandlers({
      withDb: makeRealWithDb(agentDatabase),
    });

    const error = await settledError(
      registeredInvokeHandler("desktop:db:get-token-analytics")(TRUSTED_EVENT)
    );

    assert.ok(
      error instanceof DbHostExitError,
      "an un-opted-in handler must surface the exit unchanged"
    );
    assert.equal(touches(), 1);
  });

  it("re-drives the Sessions page-data channel", async () => {
    const { agentDatabase, touches } = makeProbeDatabase("syncSource");
    registerSharedSessionAndBranchIpcHandlers({
      withDb: makeRealWithDb(agentDatabase),
      options: STUB_OPTIONS,
    });

    await settledError(
      registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData)(
        TRUSTED_EVENT,
        {}
      )
    );

    assert.equal(touches(), 2);
  });

  it("re-drives the Sessions usage channel", async () => {
    const { agentDatabase, touches } = makeProbeDatabase("syncSource");
    registerSharedSessionAndBranchIpcHandlers({
      withDb: makeRealWithDb(agentDatabase),
      options: STUB_OPTIONS,
    });

    await settledError(
      registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage)(
        TRUSTED_EVENT,
        {}
      )
    );

    assert.equal(touches(), 2);
  });

  it.each([
    SHARED_BRANCHES_IPC_CHANNELS.list,
    SHARED_BRANCHES_IPC_CHANNELS.analytics,
  ])(
    "re-drives the Branches %s channel THROUGH its sanitizing boundary",
    async (channel) => {
      const { agentDatabase, touches } = makeProbeDatabase("syncSource");
      registerSharedSessionAndBranchIpcHandlers({
        withDb: makeRealWithDb(agentDatabase),
        options: STUB_OPTIONS,
      });

      await settledError(registeredInvokeHandler(channel)(TRUSTED_EVENT, {}));

      assert.equal(
        touches(),
        2,
        "rethrowAsBranchSourceError discards the message, so this only re-drives if the `cause` link survives"
      );
    }
  );
});

type MaintenanceDepsOverrides = {
  collectors?: readonly HarnessCollector[];
  rebuildSessionFromParse?: (
    session: NormalizedSession,
    harness: Harness
  ) => Promise<{
    rebuilt: boolean;
    activeRace: boolean;
    needsResync?: boolean;
  }>;
  enqueueOutboxEntries?: (
    sourceKey: string,
    entries: readonly { externalSessionId: string }[]
  ) => Promise<void>;
  onInvalidate?: () => unknown;
  onStoreOp?: (name: string) => void;
  computeTargetId?: string;
  maintenanceProgress?: MaintenanceProgressState;
};

function makeMaintenanceDeps(
  listStaleRevisionSessions: () => Promise<unknown[]>,
  logs: string[],
  overrides: MaintenanceDepsOverrides = {}
): PostBootMaintenanceDeps {
  return {
    isMaintenanceActive: () => true,
    setMaintenancePhase: (generation, phase) =>
      overrides.maintenanceProgress?.setPhase(generation, phase),
    setMaintenancePhaseProgress: (generation, phase, progress) =>
      overrides.maintenanceProgress?.setPhaseProgress(
        generation,
        phase,
        progress
      ),
    agentDatabase: {
      listStaleRevisionSessions,
      rebuildSessionFromParse: overrides.rebuildSessionFromParse,
      sessions: {
        invalidateHistoricalDetails: () => overrides.onInvalidate?.(),
      },
      syncSource: overrides.enqueueOutboxEntries
        ? { enqueueOutboxEntries: overrides.enqueueOutboxEntries }
        : undefined,
    } as unknown as DbHostAgentDatabase,
    getCollectors: () => overrides.collectors ?? [],
    getHistoricalParseRunner: () => null,
    invokeStoreOp: (name: string) => {
      overrides.onStoreOp?.(name);
      return Promise.resolve(null);
    },
    getWindow: () => null,
    log: (message: string) => logs.push(message),
    isDbHostUnderMemoryPressure: () => false,
    cooperativeDelay: () => Promise.resolve(),
    resolveComputeTargetId: () => overrides.computeTargetId ?? null,
  };
}

describe("the db-host-exit re-drive is installed on the DATA_REVISION rebuild (ISS-5808)", () => {
  it("re-drives the rebuild pass against the replacement host", async () => {
    const logs: string[] = [];
    let calls = 0;
    const deps = makeMaintenanceDeps(() => {
      calls++;
      if (calls === 1) {
        return Promise.reject(
          new DbHostExitError(0, true, "db-host exited (code: 0)")
        );
      }
      return Promise.resolve([]);
    }, logs);

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.equal(calls, 2, "the rebuild must be re-attempted, not abandoned");
    assert.deepEqual(
      logs.filter((line) => line.startsWith("data-revision rebuild failed")),
      [],
      "a pass that recovered must not also report a failure"
    );
  });

  it("still reports a failure once the re-drive bound is exhausted", async () => {
    const logs: string[] = [];
    let calls = 0;
    const deps = makeMaintenanceDeps(() => {
      calls++;
      return Promise.reject(
        new DbHostExitError(0, true, "db-host exited (code: 0)")
      );
    }, logs);

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.equal(calls, DB_HOST_EXIT_MAX_ATTEMPTS);
    assert.ok(
      logs.some((line) => line.startsWith("data-revision rebuild failed")),
      "an exhausted re-drive must never read as a completed pass"
    );
  });
});

const COMPUTE_TARGET_ID = "compute-target-1";
function staleRow(id: string): { id: string; harness: string; status: string } {
  return { id, harness: "claude", status: "inactive" };
}

function sessionCollector(ids: readonly string[]): HarnessCollector {
  return fakeCollector("claude", {
    sources: ids.map((id) => `/transcripts/${id}.jsonl`),
    sessionIdForSource: (source: string) =>
      source.replace("/transcripts/", "").replace(".jsonl", ""),
    parse: (source: string) =>
      Promise.resolve([
        makePopulatedSession({
          sessionId: source.replace("/transcripts/", "").replace(".jsonl", ""),
        }),
      ]),
  });
}

describe("committed rebuild results survive a db-host-exit re-drive (ISS-5808)", () => {
  it("carries a session committed before the exit into the sync enqueue and the invalidation", async () => {
    const logs: string[] = [];
    const enqueued: string[] = [];
    let invalidations = 0;
    const rebuiltIds: string[] = [];
    let staleCalls = 0;

    const deps = makeMaintenanceDeps(
      () => {
        staleCalls++;
        return Promise.resolve(
          staleCalls === 1 ? [staleRow("a"), staleRow("b")] : [staleRow("b")]
        );
      },
      logs,
      {
        collectors: [sessionCollector(["a", "b"])],
        computeTargetId: COMPUTE_TARGET_ID,
        onInvalidate: () => {
          invalidations++;
        },
        enqueueOutboxEntries: (_sourceKey, entries) => {
          enqueued.push(...entries.map((entry) => entry.externalSessionId));
          return Promise.resolve();
        },
        rebuildSessionFromParse: (session) => {
          rebuiltIds.push(session.sessionId);
          if (session.sessionId === "b" && rebuiltIds.length === 2) {
            return Promise.reject(
              new DbHostExitError(0, true, "db-host exited (code: 0)")
            );
          }
          return Promise.resolve({
            rebuilt: true,
            activeRace: false,
            needsResync: true,
          });
        },
      }
    );

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.equal(staleCalls, 2, "the rebuild must have been re-driven once");
    assert.deepEqual(
      [...enqueued].sort(),
      ["a", "b"],
      "a session committed by the abandoned attempt must still reach the sync outbox"
    );
    assert.ok(
      invalidations > 0,
      "the renderer must not keep serving pre-rebuild rows for work that landed"
    );
  });

  it("still invalidates when the ONLY stale row committed and its response was lost", async () => {
    const logs: string[] = [];
    const enqueued: string[] = [];
    let invalidations = 0;
    let staleCalls = 0;

    const deps = makeMaintenanceDeps(
      () => {
        staleCalls++;
        return Promise.resolve(staleCalls === 1 ? [staleRow("only")] : []);
      },
      logs,
      {
        collectors: [sessionCollector(["only"])],
        computeTargetId: COMPUTE_TARGET_ID,
        onInvalidate: () => {
          invalidations++;
        },
        enqueueOutboxEntries: (_sourceKey, entries) => {
          enqueued.push(...entries.map((entry) => entry.externalSessionId));
          return Promise.resolve();
        },
        rebuildSessionFromParse: () =>
          Promise.reject(
            new DbHostExitError(0, true, "db-host exited (code: 0)")
          ),
      }
    );

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.equal(staleCalls, 2);
    assert.deepEqual(
      enqueued,
      [],
      "there is no id to enqueue — the incremental updated_at cursor owns this row"
    );
    assert.equal(
      invalidations,
      1,
      "an abandoned attempt may have committed, so the caches must be dropped on its behalf"
    );
  });

  it("a hand-off that itself fails on the dead host is logged, not thrown", async () => {
    const logs: string[] = [];
    const storeOps: string[] = [];
    let staleCalls = 0;

    const deps = makeMaintenanceDeps(
      () => {
        staleCalls++;
        return Promise.resolve(staleCalls === 1 ? [staleRow("only")] : []);
      },
      logs,
      {
        collectors: [sessionCollector(["only"])],
        computeTargetId: COMPUTE_TARGET_ID,
        onStoreOp: (name) => storeOps.push(name),
        onInvalidate: () => {
          throw new DbHostExitError(0, true, "db-host exited (code: 0)");
        },
        rebuildSessionFromParse: () =>
          Promise.reject(
            new DbHostExitError(0, true, "db-host exited (code: 0)")
          ),
      }
    );

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.ok(
      logs.some((line) =>
        line.startsWith("data-revision rebuild result hand-off failed")
      ),
      "the hand-off failure must be reported, not swallowed"
    );
    assert.ok(
      storeOps.length > 1,
      `the passes behind the rebuild must still run; store ops seen: ${storeOps.join(", ")}`
    );
  });

  it("a hand-off failure during a CANCELLED generation stops the chain instead of logging", async () => {
    const logs: string[] = [];
    const storeOps: string[] = [];
    let staleCalls = 0;
    let active = true;

    const deps = makeMaintenanceDeps(
      () => {
        staleCalls++;
        return Promise.resolve(staleCalls === 1 ? [staleRow("only")] : []);
      },
      logs,
      {
        collectors: [sessionCollector(["only"])],
        computeTargetId: COMPUTE_TARGET_ID,
        onStoreOp: (name) => storeOps.push(name),
        onInvalidate: () => {
          active = false;
          throw new DbHostExitError(0, true, "db-host exited (code: 0)");
        },
        rebuildSessionFromParse: () =>
          Promise.reject(
            new DbHostExitError(0, true, "db-host exited (code: 0)")
          ),
      }
    );
    deps.isMaintenanceActive = () => active;

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.deepEqual(
      logs.filter((line) => line.startsWith("data-revision rebuild result")),
      [],
      "a cancelled generation must not report the teardown it caused as a failure"
    );
    assert.equal(
      storeOps.length,
      1,
      `only the pre-rebuild inventory repair may have run; saw: ${storeOps.join(", ")}`
    );
  });

  it("does not let a REJECTED invalidation escape to the process handler (ISS-8776)", async () => {
    const logs: string[] = [];
    const escaped: unknown[] = [];
    const capture = (reason: unknown): void => {
      escaped.push(reason);
    };
    const priorHandlers = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", capture);
    try {
      let staleCalls = 0;
      const deps = makeMaintenanceDeps(
        () => {
          staleCalls++;
          return Promise.resolve(staleCalls === 1 ? [staleRow("only")] : []);
        },
        logs,
        {
          collectors: [sessionCollector(["only"])],
          computeTargetId: COMPUTE_TARGET_ID,
          onInvalidate: () =>
            Promise.reject(
              new DbHostExitError(0, true, "db-host exited (code: 0)")
            ),
          rebuildSessionFromParse: () =>
            Promise.resolve({
              rebuilt: true,
              activeRace: false,
              needsResync: true,
            }),
        }
      );

      await createPostBootMaintenance(deps).runPostBootMaintenance(1);
      for (let turn = 0; turn < 50; turn++) {
        await Promise.resolve();
      }
      await new Promise((resolve) => setTimeout(resolve, 0));

      assert.deepEqual(
        escaped,
        [],
        "a store bounce under the post-rebuild invalidation must not end the app"
      );
      assert.ok(
        logs.some((line) =>
          line.includes("dropped by a db-host lifecycle event")
        ),
        `the fire-and-forget guard reported the drop; saw: ${logs.join(" | ")}`
      );
    } finally {
      process.removeListener("unhandledRejection", capture);
      for (const handler of priorHandlers) {
        process.on(
          "unhandledRejection",
          handler as (reason: unknown, promise: Promise<unknown>) => void
        );
      }
    }
  });
});

describe("an abandoned attempt's count does not survive the re-drive (ISS-6241)", () => {
  it("clears the previous attempt's counts before the replacement attempt runs", async () => {
    const logs: string[] = [];
    let staleCalls = 0;
    const maintenanceProgress = createMaintenanceProgressState(() => true);
    let retrySampleTaken = false;
    let phaseAtRetry: MaintenancePhase | null = null;
    let processedAtRetry: number | undefined;
    let totalAtRetry: number | undefined;

    const deps = makeMaintenanceDeps(
      () => {
        staleCalls++;
        if (staleCalls > 1) {
          const sample = maintenanceProgress.read();
          retrySampleTaken = true;
          phaseAtRetry = sample.phase;
          if (sample.active && sample.phase === MaintenancePhase.Rebuild) {
            processedAtRetry = sample.processed;
            totalAtRetry = sample.total;
          }
        }
        return Promise.resolve(
          staleCalls === 1 ? [staleRow("a"), staleRow("b")] : []
        );
      },
      logs,
      {
        collectors: [sessionCollector(["a", "b"])],
        maintenanceProgress,
        rebuildSessionFromParse: (session) => {
          if (session.sessionId === "b") {
            return Promise.reject(
              new DbHostExitError(0, true, "db-host exited (code: 0)")
            );
          }
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
      }
    );

    await createPostBootMaintenance(deps).runPostBootMaintenance(1);

    assert.equal(staleCalls, 2, "the rebuild must have been re-driven once");
    assert.ok(retrySampleTaken, "the retry sample must have been taken");
    assert.equal(
      phaseAtRetry,
      MaintenancePhase.Rebuild,
      "the sample must be taken while the rebuild phase still owns the counts"
    );
    assert.equal(
      processedAtRetry,
      undefined,
      "a numerator from an abandoned attempt must not stay on screen"
    );
    assert.equal(
      totalAtRetry,
      undefined,
      "the denominator goes with it — the counts are present together or not at all"
    );
  });
});
