import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import { CLAUDE_DESKTOP_SESSIONS_HOME_ENV } from "../src/main/collectors/claude/claude-desktop-origin.js";
import {
  coerceSharedAgentSessionsListRequest,
  coerceSharedAgentSessionsQuery,
} from "../src/main/dashboard/agent-dashboard-ipc-coercion.js";
import type { WithDb } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { SharedAgentSessionsInputError } from "../src/main/session/shared-agent-sessions-query.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";
import {
  SHARED_AGENT_SESSIONS_IPC_CHANNELS,
  type SharedAgentSessionDetail,
} from "../src/shared/shared-agent-sessions-contract.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";
import {
  createFakeSource,
  session as sessionFixture,
} from "./shared-agent-sessions-test-helpers.js";

const NOT_A_LIST_PATTERN = /sorts is not a list/;

const STUB_OPTIONS = {
  getWindow: () => null,
  isTrustedSender: () => true,
  onTerminalFailure: () => undefined,
} as unknown as AgentDashboardDesignSystemRuntimeOptions;

const TRUSTED_EVENT = { sender: {} };

describe("shared agent sessions request validation", () => {
  it("keeps modelled fields and strips an unknown newer key", () => {
    const query = coerceSharedAgentSessionsQuery({
      search: "deploy",
      userIds: ["user-alex"],
      quality: "substantive",
      viewerScope: "org",
      projectIds: ["project-1"],
    });

    assert.equal(query.search, "deploy");
    assert.deepEqual(query.userIds, ["user-alex"]);
    assert.equal(query.quality, "substantive");
    assert.equal(Object.hasOwn(query, "viewerScope"), false);
    assert.equal(Object.hasOwn(query, "projectIds"), false);
  });

  it("degrades a malformed modelled field to absent without throwing", () => {
    const query = coerceSharedAgentSessionsQuery({
      search: "deploy",
      limit: "50",
      quality: "bogus",
      statuses: "active",
    });

    assert.equal(query.search, "deploy");
    assert.equal(query.limit, undefined);
    assert.equal(query.quality, undefined);
    assert.equal(query.statuses, undefined);
  });

  it("falls back to an empty request for a non-object payload", () => {
    assert.deepEqual(coerceSharedAgentSessionsListRequest("nope"), {});
    assert.deepEqual(coerceSharedAgentSessionsListRequest(null), {});
    assert.deepEqual(coerceSharedAgentSessionsListRequest(undefined), {});
  });

  it("preserves the three-way `ids` distinction", () => {
    assert.equal(
      Object.hasOwn(coerceSharedAgentSessionsListRequest({}), "ids"),
      false
    );

    const malformed = coerceSharedAgentSessionsListRequest({
      ids: "session-1",
    });
    assert.equal(Object.hasOwn(malformed, "ids"), true);
    assert.equal(malformed.ids, undefined);

    assert.deepEqual(
      coerceSharedAgentSessionsListRequest({ ids: ["session-1"] }).ids,
      ["session-1"]
    );
  });

  it("keeps the valid entries of a mixed array instead of dropping the facet", () => {
    const request = coerceSharedAgentSessionsListRequest({
      userIds: ["user-alex", 7],
      ids: ["session-1", 7],
      statuses: ["active", null, "completed"],
    });

    assert.deepEqual(request.userIds, ["user-alex"]);
    assert.deepEqual(request.ids, ["session-1"]);
    assert.deepEqual(request.statuses, ["active", "completed"]);
  });

  it("keeps an all-invalid array present and empty rather than absent", () => {
    const request = coerceSharedAgentSessionsListRequest({ ids: [7, null] });

    assert.equal(Object.hasOwn(request, "ids"), true);
    assert.deepEqual(request.ids, []);
  });

  it("passes `sorts` through untouched rather than validating it", () => {
    assert.equal(
      Object.hasOwn(coerceSharedAgentSessionsQuery({}), "sorts"),
      false
    );
    assert.equal(
      coerceSharedAgentSessionsQuery({ sorts: "nope" }).sorts,
      "nope"
    );
    assert.deepEqual(
      coerceSharedAgentSessionsQuery({ sorts: ["startedAt:desc"] }).sorts,
      ["startedAt:desc"]
    );
  });
});

describe("shared agent sessions request validation wiring", () => {
  let mock: ElectronModuleMock;
  let registerSharedSessionAndBranchIpcHandlers: (deps: {
    withDb: WithDb;
    options: AgentDashboardDesignSystemRuntimeOptions;
  }) => void;

  beforeAll(async () => {
    mock = registerElectronModuleMock();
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

  function registerSessionsChannels(
    sourceOptions: Parameters<typeof createFakeSource>[0] = {},
    wiring: {
      agentDatabase?: Record<string, unknown>;
      options?: Partial<AgentDashboardDesignSystemRuntimeOptions>;
    } = {}
  ) {
    const source = createFakeSource(sourceOptions);
    const agentDatabase = {
      syncSource: source,
      ...wiring.agentDatabase,
    } as unknown as DbHostAgentDatabase;
    const withDb: WithDb =
      (handler) =>
      (_event, ...args) =>
        Promise.resolve(handler(agentDatabase, ...args));
    registerSharedSessionAndBranchIpcHandlers({
      withDb,
      options: { ...STUB_OPTIONS, ...wiring.options },
    });
    return source;
  }

  function registerAnalyticsChannel() {
    return registerSessionsChannels({
      aggregateAnalytics: () => ({
        byTool: [],
        byAgentType: [],
        byRepository: [],
      }),
    });
  }

  function hydratedIds(source: ReturnType<typeof createFakeSource>) {
    return [
      ...new Set(
        source.calls
          .filter((call) => call.kind === "loadSyncedSessions")
          .flatMap((call) => call.ids ?? [])
      ),
    ].sort();
  }

  it("applies a real filter arriving beside an unknown newer key", async () => {
    const source = registerAnalyticsChannel();

    await registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics)(
      TRUSTED_EVENT,
      { userIds: ["user-alex"], viewerScope: "org", projectIds: ["project-1"] }
    );

    assert.deepEqual(source.calls[0]?.aggregateFilters, {
      dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
      userIds: ["user-alex"],
    });
  });

  it("still refuses an unreadable `sorts` through the real channel", async () => {
    registerAnalyticsChannel();

    await assert.rejects(
      async () => {
        await registeredInvokeHandler(
          SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics
        )(TRUSTED_EVENT, { sorts: "nope" });
      },
      (error: unknown) =>
        error instanceof SharedAgentSessionsInputError &&
        NOT_A_LIST_PATTERN.test(error.message)
    );
  });

  it("keeps an explicit `ids` request off the aggregate fast path", async () => {
    const source = registerAnalyticsChannel();

    await registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics)(
      TRUSTED_EVENT,
      { ids: ["session-1"], userIds: ["user-alex"] }
    );

    assert.equal(
      source.calls.some((call) => call.kind === "aggregateAnalytics"),
      false
    );
  });

  it("narrows the LIST channel to a mixed `ids` array's valid entries", async () => {
    const source = registerSessionsChannels();

    await registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.list)(
      TRUSTED_EVENT,
      { ids: ["session-a", 7], viewerScope: "org" }
    );

    assert.deepEqual(hydratedIds(source), ["session-a"]);
  });

  it("narrows the PAGE-DATA channel to a mixed `ids` array's valid entries", async () => {
    const source = registerSessionsChannels();

    await registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData)(
      TRUSTED_EVENT,
      { ids: ["session-a", 7], viewerScope: "org" }
    );

    assert.deepEqual(hydratedIds(source), ["session-a"]);
  });

  it("keeps the USAGE channel's owner scope from a mixed `userIds` array", async () => {
    const source = registerSessionsChannels({
      aggregateUsage: () => ({
        totalSessions: 0,
        earliestSessionAt: null,
        latestSessionAt: null,
        tokenGroups: [],
        harnessSessionCounts: [],
        userSessionCounts: [],
        repoSessionCounts: [],
      }),
    });

    await registeredInvokeHandler(SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage)(
      TRUSTED_EVENT,
      { userIds: ["user-alex", 7], viewerScope: "org" }
    );

    assert.deepEqual(
      source.calls.find((call) => call.kind === "aggregateUsage")
        ?.aggregateFilters,
      {
        dateWindowField: SESSIONS_SURFACE_DATE_WINDOW_FIELD,
        userIds: ["user-alex"],
      }
    );
  });

  it("feeds the DETAIL channel the list's transcript verdict inputs", async () => {
    const emptyRoot = mkdtempSync(join(tmpdir(), "iss-9884-detail-wiring-"));
    const restoreEnv = pointCollectorRootsAt(emptyRoot);
    const requested: string[][] = [];
    try {
      registerSessionsChannels(
        { sessions: { "session-a": sessionFixture({ id: "session-a" }) } },
        {
          agentDatabase: {
            transcriptSync: {
              listMainBlobStates: (ids: string[]) => {
                requested.push(ids);
                return Promise.resolve([
                  {
                    externalSessionId: "session-a",
                    status: TranscriptSyncStatus.Dead,
                    syncedByteOffset: 0,
                    syncedComputeTargetId: null,
                    cloudUploadedAt: null,
                    cloudUploadedComputeTargetId: null,
                    terminalSkipReason:
                      TranscriptSkipReason.EnvironmentUnavailable,
                  },
                ]);
              },
            },
          },
          options: {
            getComputeTargetId: () => "target-123",
            userDataPath: emptyRoot,
          },
        }
      );

      const detail = (await registeredInvokeHandler(
        SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail
      )(TRUSTED_EVENT, "session-a")) as SharedAgentSessionDetail | null;

      assert.deepEqual(requested, [["session-a"]]);
      assert.equal(
        detail?.transcriptDisposition,
        TranscriptDisposition.FailedTransient
      );
      assert.equal(
        detail?.transcriptDispositionReason,
        TranscriptSkipReason.EnvironmentUnavailable
      );
    } finally {
      restoreEnv();
      rmSync(emptyRoot, { recursive: true, force: true });
    }
  });
});

const COLLECTOR_ROOT_ENV_KEYS = [
  "HOME",
  "APPDATA",
  "XDG_CONFIG_HOME",
  "CLAUDE_HOME",
  CLAUDE_DESKTOP_SESSIONS_HOME_ENV,
  "CODEX_HOME",
  "COPILOT_HOME",
  "COPILOT_VSCODE_STORAGE_DIR",
  "CURSOR_HOME",
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_DATA_DIR",
] as const;

function pointCollectorRootsAt(root: string): () => void {
  const saved = COLLECTOR_ROOT_ENV_KEYS.map(
    (key) => [key, process.env[key]] as const
  );
  for (const key of COLLECTOR_ROOT_ENV_KEYS) {
    process.env[key] = root;
  }
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  };
}
