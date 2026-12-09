import assert from "node:assert/strict";
import {
  BranchTraceUnavailableReason,
  unavailableBranchTraceResult,
} from "@repo/api/src/types/branch-trace.js";
import { test } from "vitest";
import {
  DESIGN_SYSTEM_DB_IPC_CHANNELS,
  type IpcHandleRegistrar,
  installDisabledAgentDashboardDbIpcHandlers,
} from "../src/main/dashboard/agent-dashboard-ipc-contract.js";
import {
  emptySharedAgentSessionsAnalytics,
  emptySharedAgentSessionsListResponse,
  emptySharedAgentSessionsUsageSummary,
  SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST,
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
} from "../src/shared/shared-agent-sessions-contract.js";
import {
  emptySharedBranchesAnalytics,
  emptySharedBranchesListResponse,
  emptySharedBranchesUsageSummary,
  SHARED_BRANCHES_IPC_CHANNEL_LIST,
  SHARED_BRANCHES_IPC_CHANNELS,
} from "../src/shared/shared-branches-contract.js";
import { THREAD_VIEWED_CHANNEL } from "../src/shared/thread-viewership-contract.js";

type Listener = (event: unknown, ...args: unknown[]) => unknown;

function makeFakeRegistrar(): {
  registrar: IpcHandleRegistrar;
  handlers: Map<string, Listener>;
} {
  const handlers = new Map<string, Listener>();
  const registrar: IpcHandleRegistrar = {
    handle(channel, listener) {
      if (handlers.has(channel)) {
        throw new Error(
          `Attempted to register a second handler for '${channel}'`
        );
      }
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  };
  return { registrar, handlers };
}

function invokeDisabled(
  handlers: Map<string, Listener>,
  channel: string,
  ...args: unknown[]
): unknown {
  const listener = handlers.get(channel);
  if (!listener) {
    throw new Error(`missing disabled handler for ${channel}`);
  }
  return listener(undefined, ...args);
}

test("installs disabled DB IPC responders for every design-system channel", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);
  for (const channel of DESIGN_SYSTEM_DB_IPC_CHANNELS) {
    assert.ok(handlers.has(channel), `missing disabled handler for ${channel}`);
  }
});

test("is collision-safe when live handlers are already registered", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  for (const channel of DESIGN_SYSTEM_DB_IPC_CHANNELS) {
    registrar.handle(channel, () => "live");
  }

  assert.doesNotThrow(() =>
    installDisabledAgentDashboardDbIpcHandlers(registrar)
  );

  const sample = DESIGN_SYSTEM_DB_IPC_CHANNELS[0];
  const listener = handlers.get(sample);
  assert.ok(listener);
  assert.notEqual(listener?.(undefined), "live");
});

test("installs disabled shared-branches responders returning canonical empty/null", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);

  for (const channel of SHARED_BRANCHES_IPC_CHANNEL_LIST) {
    assert.ok(handlers.has(channel), `missing disabled handler for ${channel}`);
  }
  assert.deepEqual(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.list)?.(undefined),
    emptySharedBranchesListResponse()
  );
  assert.deepEqual(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.usage)?.(undefined),
    emptySharedBranchesUsageSummary()
  );
  assert.deepEqual(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.analytics)?.(undefined),
    emptySharedBranchesAnalytics()
  );
  assert.equal(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.detail)?.(undefined),
    null
  );
  assert.deepEqual(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.trace)?.(undefined),
    unavailableBranchTraceResult([], BranchTraceUnavailableReason.Unknown)
  );
});

test("installs disabled shared-session responders returning canonical empty/null", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);

  for (const channel of SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST) {
    assert.ok(handlers.has(channel), `missing disabled handler for ${channel}`);
  }
  assert.deepEqual(
    handlers.get(SHARED_AGENT_SESSIONS_IPC_CHANNELS.list)?.(undefined),
    emptySharedAgentSessionsListResponse()
  );
  assert.deepEqual(
    handlers.get(SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage)?.(undefined),
    emptySharedAgentSessionsUsageSummary()
  );
  assert.deepEqual(
    handlers.get(SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics)?.(undefined),
    emptySharedAgentSessionsAnalytics()
  );
  assert.equal(
    handlers.get(SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail)?.(undefined),
    null
  );
  assert.equal(
    handlers.get(SHARED_AGENT_SESSIONS_IPC_CHANNELS.events)?.(undefined),
    null
  );
});

test("replaces already-registered live branch handlers after a startup failure", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  for (const channel of SHARED_BRANCHES_IPC_CHANNEL_LIST) {
    registrar.handle(channel, () => "live-branch");
  }

  assert.doesNotThrow(() =>
    installDisabledAgentDashboardDbIpcHandlers(registrar)
  );

  assert.deepEqual(
    handlers.get(SHARED_BRANCHES_IPC_CHANNELS.list)?.(undefined),
    emptySharedBranchesListResponse()
  );
});

test("disabled paged and kanban responses preserve caller window arguments", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);

  assert.deepEqual(
    invokeDisabled(handlers, "desktop:db:get-sessions-page", {
      limit: 17,
      offset: 34,
    }),
    { sessions: [], total: 0, limit: 17, offset: 34 }
  );
  assert.deepEqual(
    invokeDisabled(
      handlers,
      "desktop:db:get-kanban-pages",
      ["active", 42, "error", null],
      13
    ),
    {
      active: { sessions: [], total: 0, limit: 13, offset: 0 },
      error: { sessions: [], total: 0, limit: 13, offset: 0 },
    },
    "non-string statuses must not become response keys"
  );
});

test("disabled insights return the exact empty shape for each section", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);
  const emptyTimeSeries = { series: [], points: [] };

  assert.deepEqual(
    invokeDisabled(handlers, "desktop:db:get-insights", "utilization"),
    {
      kpis: [],
      charts: {
        eventActivity: emptyTimeSeries,
        eventVolume: emptyTimeSeries,
        eventsByType: [],
        sessionsByStatus: [],
        reviewQueue: [],
      },
    }
  );
  assert.deepEqual(
    invokeDisabled(handlers, "desktop:db:get-insights", "agents"),
    {
      kpis: [],
      charts: {
        modelUsageOverTime: emptyTimeSeries,
        modelBreakdown: [],
        tokenDistribution: [],
        toolUsage: [],
        agentsByStatus: [],
        agentsByType: [],
        toolRunsOverTime: emptyTimeSeries,
      },
    }
  );
  assert.deepEqual(
    invokeDisabled(handlers, "desktop:db:get-insights", "delivery"),
    {
      kpis: [],
      charts: {
        prTrend: emptyTimeSeries,
        klocTrend: emptyTimeSeries,
        locTrend: emptyTimeSeries,
        prByRepo: [],
        meanTimeToMerge: [],
        prByState: [],
        branchLifespan: [],
        branchesWithoutPr: [],
      },
    }
  );
});

test("disabled viewership and default list arms stay contract-complete", () => {
  const { registrar, handlers } = makeFakeRegistrar();
  installDisabledAgentDashboardDbIpcHandlers(registrar);

  assert.deepEqual(invokeDisabled(handlers, THREAD_VIEWED_CHANNEL), {
    recorded: false,
  });
  assert.deepEqual(
    invokeDisabled(handlers, "desktop:db:get-sessions"),
    [],
    "the named default arm must remain an empty list"
  );
});

test("the canonical empty usage summary publishes a zeroed cost split (ISS-4773)", () => {
  const empty = emptySharedAgentSessionsUsageSummary();

  assert.equal(
    empty.meteredEstimatedCost,
    0,
    "an empty read from a current producer must say zero, not stay silent"
  );
  assert.equal(empty.unknownEstimatedCost, 0);
  assert.equal(
    (empty.meteredEstimatedCost ?? 0) + (empty.unknownEstimatedCost ?? 0),
    empty.apiEstimatedCost
  );
});
