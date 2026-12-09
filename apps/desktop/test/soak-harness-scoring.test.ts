import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "@repo/api/src/types/agent-session";
import { afterAll, describe, test } from "vitest";
import type { MockCloudServer } from "./soak/mock-cloud-server.js";
import { startMockCloudServer } from "./soak/mock-cloud-server.js";
import type { ReadBackResponse } from "./soak/soak-cloud-content.js";
import {
  type CyclePhases,
  quiesceThenReadBack,
  runCycle,
  sampleDrainState,
} from "./soak/soak-cycle.js";
import { buildCycleRecord } from "./soak/soak-cycle-record.js";
import { newPageReadStats } from "./soak/soak-page-read.js";
import type {
  AuthBlobs,
  CycleContext,
  CycleRecord,
  CycleState,
  CycleWorkspace,
  LaunchedSoakApp,
  Mode,
  OutboxDepths,
  SoakOptions,
} from "./soak/soak-types.js";

const COMPUTE_TARGET_ID = "00000000-0000-4000-8000-000000000000";
const SYNC_PATH = "/desktop/agent-sessions/sync";
const REQUEST_TIMEOUT_MS = 10_000;

const startedServers: MockCloudServer[] = [];

afterAll(async () => {
  for (const server of startedServers.splice(0)) {
    await server.close().catch(() => undefined);
  }
});

function makeOptions(overrides: Partial<SoakOptions> = {}): SoakOptions {
  return {
    cycles: 1,
    mode: "clean",
    out: "/dev/null",
    snapshot: "/dev/null",
    drainBudgetMs: 60_000,
    workRoot: "/dev/null",
    loadGateMax: 25,
    ...overrides,
  };
}

function makeLaunched(exitCode: number | null): LaunchedSoakApp {
  return {
    app: {} as LaunchedSoakApp["app"],
    page: {} as LaunchedSoakApp["page"],
    oomHits: new Set<string>(),
    child: {
      exitCode,
      signalCode: null,
      pid: 4242,
    } as LaunchedSoakApp["child"],
  };
}

function makeState(overrides: Partial<CycleState> = {}): CycleState {
  return {
    launched: makeLaunched(null),
    oomHitSets: [],
    pageReads: { ...newPageReadStats(), ok: 1, latenciesMs: [12] },
    monotonicViolations: [],
    notes: [],
    failReasons: [],
    dbHostKills: 0,
    dbHostRecovered: null,
    appKills: 0,
    appRelaunched: null,
    unexpectedAppExit: false,
    drainCompleted: true,
    lastDepth: 0,
    ...overrides,
  };
}

function makeWorkspace(
  baseline: string[],
  overrides: { localSessionIds?: string[]; userDataDir?: string } = {}
): CycleWorkspace {
  const userDataDir = overrides.userDataDir ?? "/dev/null";
  return {
    userDataDir,
    dbPath: "/dev/null",
    artifactsDir: "/dev/null",
    stdioLogPath: "/dev/null",
    baseline,
    localSessionIds: overrides.localSessionIds ?? baseline,
    localSessionsWithEvents: [],
    startDepths: {
      pending: baseline.length,
      deadLettered: 0,
      invocationPending: 0,
    },
  };
}

function makeContext(
  mock: MockCloudServer,
  baseline: string[],
  overrides: { mode?: Mode; localSessionIds?: string[] } = {}
): CycleContext {
  return {
    cycleIndex: 1,
    options: makeOptions({ mode: overrides.mode ?? "clean" }),
    mock,
    homes: {},
    workspace: makeWorkspace(baseline, overrides),
    startMs: Date.now() - 1000,
  };
}

const ZERO_DEPTHS: OutboxDepths = {
  pending: 0,
  deadLettered: 0,
  invocationPending: 0,
};

function scoreCycle(
  mock: MockCloudServer,
  baseline: string[],
  state: CycleState,
  overrides: {
    mode?: Mode;
    localSessionIds?: string[];
    readBack?: ReadBackResponse | null;
  } = {}
): CycleRecord {
  return buildCycleRecord(makeContext(mock, baseline, overrides), state, {
    startedAt: new Date().toISOString(),
    loadAvgStart: 1,
    endDepths: ZERO_DEPTHS,
    readBack: overrides.readBack ?? mock.readBack(),
  });
}

async function startServer(): Promise<MockCloudServer> {
  const server = await startMockCloudServer({
    computeTargetId: COMPUTE_TARGET_ID,
  });
  startedServers.push(server);
  return server;
}

async function postSyncBatch(
  mock: MockCloudServer,
  sessions: {
    externalSessionId: string;
    dataRevision?: number;
    chunk?: { index: number; total: number };
  }[],
  batchId: string
): Promise<void> {
  const response = await fetch(`${mock.apiOrigin}${SYNC_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId,
      syncMode: "full",
      sessionCount: sessions.length,
      sessions: sessions.map((session) => ({
        status: "inactive",
        startedAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T01:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        ...session,
      })),
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== 200) {
    throw new Error(`mock sync ingest returned ${response.status}`);
  }
  await response.json();
}

describe("soak harness cycle verdict", () => {
  test("a monotonic violation is a fail reason, not a silent PASS", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b1");
    const state = makeState({
      monotonicViolations: [{ atMs: 500, from: 10, to: 12 }],
    });

    const record = scoreCycle(mock, ["s1"], state);

    assert.equal(record.invariants.monotonicDrain, false);
    assert.ok(
      record.failReasons.includes("monotonic_violations:1"),
      `expected a monotonic fail reason, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("a clean cycle with no violation records no monotonic reason", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b1");

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.invariants.monotonicDrain, true);
    assert.deepEqual(record.failReasons, []);
  });

  test("a session delivered outside the baseline is a fail reason", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1" }, { externalSessionId: "rogue" }],
      "b1"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.extraSyncedCount, 1);
    assert.equal(record.lostSessionCount, 0);
    assert.ok(
      record.failReasons.includes("extra_synced:1"),
      `expected an extra-synced fail reason, got ${JSON.stringify(record.failReasons)}`
    );
  });
});

describe("soak harness duplicate delivery", () => {
  test("the same payload delivered twice is still a dup violation", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.redeliveredSessionCount, 1);
    assert.equal(record.invariants.noDup, false);
    assert.ok(
      record.failReasons.includes("dup:1"),
      `expected a dup fail reason, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("a re-sync at a newer dataRevision is not a dup", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.rawSessionReceives, 2);
    assert.equal(record.syncedSessionCount, 1);
    assert.equal(
      record.redeliveredSessionCount,
      1,
      "the second delivery must stay visible as re-delivery volume"
    );
    assert.equal(record.invariants.noDup, true);
    assert.deepEqual(record.failReasons, []);
  });

  test("a re-sync alongside a genuine duplicate scores only the repeated revision", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [
        { externalSessionId: "dup", dataRevision: 72 },
        { externalSessionId: "clean", dataRevision: 72 },
      ],
      "b1"
    );
    for (const batchId of ["b2", "b3"]) {
      await postSyncBatch(
        mock,
        [{ externalSessionId: "dup", dataRevision: 75 }],
        batchId
      );
    }
    await postSyncBatch(
      mock,
      [{ externalSessionId: "clean", dataRevision: 75 }],
      "b4"
    );

    const record = scoreCycle(mock, ["dup", "clean"], makeState());

    assert.equal(record.rawSessionReceives, 5);
    assert.equal(
      record.redeliveredSessionCount,
      2,
      "both sessions were delivered more than once"
    );
    assert.equal(record.invariants.noDup, false);
    assert.ok(
      record.failReasons.includes("dup:1"),
      `only the repeated revision is a duplicate, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("a delivery below an already-sent revision is a stale-revision fail", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.staleRevisionDeliveryCount, 1);
    assert.equal(record.invariants.noDup, true);
    assert.deepEqual(record.staleRevisionDeliverySample, ["s1#72"]);
    assert.ok(
      record.failReasons.includes("stale_revision:1"),
      `expected a stale-revision fail reason, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("a revision STAGED by chunk 0 already bars an older interleaved payload", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [
        {
          externalSessionId: "s1",
          dataRevision: 75,
          chunk: { index: 0, total: 2 },
        },
      ],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b2"
    );
    await postSyncBatch(
      mock,
      [
        {
          externalSessionId: "s1",
          dataRevision: 75,
          chunk: { index: 1, total: 2 },
        },
      ],
      "b3"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.staleRevisionDeliveryCount, 1);
    assert.deepEqual(record.staleRevisionDeliverySample, ["s1#72"]);
    assert.ok(
      record.failReasons.includes("stale_revision:1"),
      `a payload under a STAGED revision is stale, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("a chunk sequence still commits over the marker its own chunk 0 staged", async () => {
    const mock = await startServer();
    mock.resetStats();
    for (const index of [0, 1]) {
      await postSyncBatch(
        mock,
        [
          {
            externalSessionId: "s1",
            dataRevision: 75,
            chunk: { index, total: 2 },
          },
        ],
        `b${index}`
      );
    }

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.staleRevisionDeliveryCount, 0);
    assert.equal(record.syncedSessionCount, 1);
    assert.deepEqual(record.failReasons, []);
  });

  test("a re-delivery is noted on every cycle, including a passing one", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.deepEqual(record.failReasons, []);
    assert.ok(
      record.notes.includes("redelivered:1"),
      `re-delivery volume must be recorded, got ${JSON.stringify(record.notes)}`
    );
  });

  test("a chunk sequence re-sent whole at the same revision is a dup", async () => {
    const mock = await startServer();
    mock.resetStats();
    for (const batch of ["first", "second"]) {
      for (const index of [0, 1]) {
        await postSyncBatch(
          mock,
          [
            {
              externalSessionId: "chunked",
              dataRevision: 7,
              chunk: { index, total: 2 },
            },
          ],
          `${batch}-chunk-${index}`
        );
      }
    }

    const record = scoreCycle(mock, ["chunked"], makeState());

    assert.equal(record.invariants.noDup, false);
    assert.ok(
      record.failReasons.includes("dup:1"),
      `expected a dup fail reason, got ${JSON.stringify(record.failReasons)}`
    );
  });

  test("ISS-4572 — the import-pending sentinel is NOT a stale revision", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: -1 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.staleRevisionDeliveryCount, 0);
    assert.ok(
      !record.failReasons.some((reason) => reason.startsWith("stale_revision")),
      `a sentinel must not fail the cycle as stale, got ${JSON.stringify(record.failReasons)}`
    );
    assert.equal(record.unrevisionedDeliveryCount, 1);
  });

  test("a delivery with NO revision is neither stale nor a dup, and stays visible", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b1"
    );
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b2");

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.staleRevisionDeliveryCount, 0);
    assert.equal(record.invariants.noDup, true);
    assert.deepEqual(record.failReasons, []);
    assert.equal(record.unrevisionedDeliveryCount, 1);
  });

  test("two deliveries with NO revision are not a duplicate — they may be two revisions", async () => {
    const mock = await startServer();
    mock.resetStats();
    for (const batchId of ["b1", "b2"]) {
      await postSyncBatch(mock, [{ externalSessionId: "s1" }], batchId);
    }

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.invariants.noDup, true);
    assert.deepEqual(record.failReasons, []);
    assert.equal(record.unrevisionedDeliveryCount, 2);
    assert.equal(record.redeliveredSessionCount, 1);
  });
});

describe("soak harness re-send waste", () => {
  test("an N-chunk delivery with no retry reports zero waste", async () => {
    const mock = await startServer();
    mock.resetStats();
    for (const index of [0, 1, 2]) {
      await postSyncBatch(
        mock,
        [
          {
            externalSessionId: "chunked",
            dataRevision: 7,
            chunk: { index, total: 3 },
          },
        ],
        `chunk-batch-${index}`
      );
    }

    const record = scoreCycle(mock, ["chunked"], makeState());

    assert.equal(record.rawSessionReceives, 3);
    assert.equal(record.syncedSessionCount, 1);
    assert.equal(
      record.resendWaste,
      0,
      "ordinary activity chunking must not read as re-send waste"
    );
  });

  test("a genuinely re-sent chunk is counted as waste", async () => {
    const mock = await startServer();
    mock.resetStats();
    for (const index of [0, 0, 1]) {
      await postSyncBatch(
        mock,
        [
          {
            externalSessionId: "chunked",
            dataRevision: 7,
            chunk: { index, total: 2 },
          },
        ],
        `resend-batch-${index}`
      );
    }

    const record = scoreCycle(mock, ["chunked"], makeState());

    assert.equal(record.rawSessionReceives, 3);
    assert.equal(record.syncedSessionCount, 1);
    assert.equal(record.resendWaste, 1);
  });

  test("a stale delivery is waste, not a delivery that paid for itself", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b1"
    );
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 72 }],
      "b2"
    );

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.rawSessionReceives, 2);
    assert.equal(record.staleRevisionDeliveryCount, 1);
    assert.equal(record.resendWaste, 1);
  });

  test("a stale CHUNK SEQUENCE is waste for every receive it consumed", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(
      mock,
      [{ externalSessionId: "s1", dataRevision: 75 }],
      "b1"
    );
    for (const index of [0, 1]) {
      await postSyncBatch(
        mock,
        [
          {
            externalSessionId: "s1",
            dataRevision: 72,
            chunk: { index, total: 2 },
          },
        ],
        `stale-chunk-${index}`
      );
    }

    const record = scoreCycle(mock, ["s1"], makeState());

    assert.equal(record.rawSessionReceives, 3);
    assert.equal(record.staleRevisionDeliveryCount, 1);
    assert.equal(record.resendWaste, 2);
  });
});

describe("soak harness liveness sampling", () => {
  test("a dead app in appkill mode is an unexpected exit", async () => {
    const mock = await startServer();
    const state = makeState({ launched: makeLaunched(1) });

    const alive = await sampleDrainState(
      makeContext(mock, ["s1"], { mode: "appkill" }),
      state,
      ZERO_DEPTHS
    );

    assert.equal(alive, false);
    assert.equal(state.unexpectedAppExit, true);
    assert.ok(state.failReasons.includes("app_exited_unexpectedly"));
  });

  test("a dead app in clean mode is an unexpected exit", async () => {
    const mock = await startServer();
    const state = makeState({ launched: makeLaunched(1) });

    const alive = await sampleDrainState(
      makeContext(mock, ["s1"], { mode: "clean" }),
      state,
      ZERO_DEPTHS
    );

    assert.equal(alive, false);
    assert.equal(state.unexpectedAppExit, true);
  });
});

describe("ISS-6099: the read-back and the stats snapshot describe one moment", () => {
  test("COUNTERFACTUAL — quiescing the sender first stops an in-flight POST failing a clean cycle", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b1");

    let senderRunning = true;
    const readBack = await quiesceThenReadBack(
      () => {
        senderRunning = false;
        return Promise.resolve();
      },
      async () => {
        const corpus = mock.readBack();
        if (senderRunning) {
          await postSyncBatch(mock, [{ externalSessionId: "late" }], "b-late");
        }
        return corpus;
      }
    );

    const record = scoreCycle(mock, ["s1"], makeState(), { readBack });

    assert.equal(record.invariants.readBackComplete, true);
    assert.deepEqual(record.failReasons, []);
  });

  test("ISS-6203: runCycle itself quiesces the sender before the read-back starts", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b1");

    const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "soak-run-cycle-"));
    const order: string[] = [];
    const corpus = mock.readBack();
    const phases: CyclePhases = {
      loadGate: () => {
        order.push("loadGate");
        return Promise.resolve(1);
      },
      prepareWorkspace: () => {
        order.push("prepareWorkspace");
        return Promise.resolve(
          makeWorkspace(["s1"], {
            userDataDir: path.join(workRoot, "cycle-1"),
          })
        );
      },
      launch: () => {
        order.push("launch");
        return Promise.resolve(makeLaunched(null));
      },
      drain: () => {
        order.push("drain");
        return Promise.resolve();
      },
      settle: () => {
        order.push("settle");
        return Promise.resolve();
      },
      readFinalDepths: () => {
        order.push("readFinalDepths");
        return Promise.resolve(ZERO_DEPTHS);
      },
      shutdown: async () => {
        order.push("shutdown:start");
        await new Promise((resolve) => setImmediate(resolve));
        order.push("shutdown:resolved");
      },
      readBack: () => {
        order.push("readBack");
        return Promise.resolve(corpus);
      },
    };

    try {
      const auth: AuthBlobs = {
        sessionFile: "/dev/null",
        signingKeysFile: "/dev/null",
      };
      const record = await runCycle(
        1,
        makeOptions({ workRoot }),
        mock,
        auth,
        {},
        phases
      );

      assert.deepEqual(order, [
        "loadGate",
        "prepareWorkspace",
        "launch",
        "drain",
        "settle",
        "readFinalDepths",
        "shutdown:start",
        "shutdown:resolved",
        "readBack",
      ]);
      assert.equal(
        record.invariants.readBackComplete,
        true,
        "and the corpus taken after the quiesce is the one the cycle is scored from"
      );
      assert.ok(
        !record.failReasons.some((reason) =>
          reason.startsWith("read_back_incomplete")
        ),
        JSON.stringify(record.failReasons)
      );
    } finally {
      fs.rmSync(workRoot, { force: true, recursive: true });
    }
  });

  test("a session genuinely missing from the corpus is still an incomplete read-back", async () => {
    const mock = await startServer();
    mock.resetStats();
    await postSyncBatch(mock, [{ externalSessionId: "s1" }], "b1");
    const corpus = mock.readBack();
    await postSyncBatch(mock, [{ externalSessionId: "s2" }], "b2");

    const record = scoreCycle(mock, ["s1", "s2"], makeState(), {
      readBack: corpus,
    });

    assert.equal(record.invariants.readBackComplete, false);
    assert.ok(
      record.failReasons.some((reason) =>
        reason.startsWith("read_back_incomplete")
      ),
      JSON.stringify(record.failReasons)
    );
  });
});
