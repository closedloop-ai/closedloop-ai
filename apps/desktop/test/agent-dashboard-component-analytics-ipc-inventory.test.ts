import assert from "node:assert/strict";
import { MAX_VERSION_USAGE_ENTRIES } from "@repo/api/src/types/agent-component-version-usage";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import { registerComponentAnalyticsIpcHandlers } from "../src/main/dashboard/agent-dashboard-component-analytics-ipc.js";
import type {
  WithDb,
  WithPrisma,
} from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { SHARED_AGENT_COMPONENTS_IPC_CHANNELS } from "../src/shared/shared-agent-components-contract.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

const readerMocks = vi.hoisted(() => ({
  queryAgentComponentFrequencyLocal: vi.fn(
    (_prisma: unknown, slug: string, days: number) => ({ slug, days })
  ),
  readAgentComponentVersionUsageLocal: vi.fn((input: unknown) => ({
    read: input,
  })),
  agentComponentsPageDataLocal: vi.fn(
    (_prisma: unknown, request: unknown, target: string | null) => ({
      request,
      target,
    })
  ),
  listAgentComponentsLocal: vi.fn(
    (
      _prisma: unknown,
      filters: unknown,
      target: string | null,
      _syncSource: unknown
    ) => ({
      filters,
      target,
    })
  ),
}));

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  return { ...stub, default: stub.default };
});

vi.mock("../src/main/dashboard/component-session-scope.js", () => ({
  queryAgentComponentFrequencyLocal:
    readerMocks.queryAgentComponentFrequencyLocal,
}));

vi.mock("../src/main/dashboard/local-version-usage-read.js", () => ({
  readAgentComponentVersionUsageLocal:
    readerMocks.readAgentComponentVersionUsageLocal,
}));

vi.mock(
  "../src/main/dashboard/agent-components-page-data-local.js",
  async () => {
    const actual = await vi.importActual<
      typeof import("../src/main/dashboard/agent-components-page-data-local.js")
    >("../src/main/dashboard/agent-components-page-data-local.js");
    return {
      ...actual,
      agentComponentsPageDataLocal: readerMocks.agentComponentsPageDataLocal,
    };
  }
);

vi.mock("../src/main/dashboard/shared-agent-components-api.js", async () => {
  const actual = await vi.importActual<
    typeof import("../src/main/dashboard/shared-agent-components-api.js")
  >("../src/main/dashboard/shared-agent-components-api.js");
  return {
    ...actual,
    listAgentComponentsLocal: readerMocks.listAgentComponentsLocal,
  };
});

const EVENT = { sender: {} };
const PRISMA = {} as DbHostAgentDatabase["prisma"];
const SYNC_SOURCE_MARK: DbHostAgentDatabase["syncSource"] = Object.create(null);
const AGENT_DATABASE = {
  prisma: PRISMA,
  syncSource: SYNC_SOURCE_MARK,
} as DbHostAgentDatabase;

beforeEach(() => {
  resetElectronModuleStub();
  vi.clearAllMocks();
});

afterEach(() => {
  resetElectronModuleStub();
});

describe("frequency channel identity guard", () => {
  for (const slug of [42, "", "x".repeat(4097)]) {
    it(`rejects ${typeof slug === "string" ? `a ${slug.length}-char slug` : "a non-string"} without querying`, async () => {
      register(() => "target");
      await assert.rejects(
        Promise.resolve(
          registeredInvokeHandler(
            SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency
          )(EVENT, slug, 7)
        ),
        { message: "Invalid component identity" }
      );
      assert.equal(
        readerMocks.queryAgentComponentFrequencyLocal.mock.calls.length,
        0
      );
    });
  }

  it("accepts a 4096-char slug and coerces the day window", async () => {
    register(() => "target");
    const slug = "x".repeat(4096);
    const result = await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency
    )(EVENT, slug, 400);
    assert.deepEqual(result, { slug, days: 30 });
  });
});

describe("list and page-data compute target", () => {
  it("forwards the compute target id when the option is present", async () => {
    register(() => "target-1");
    const list = await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list
    )(EVENT, {});
    assert.equal(readListTarget(list), "target-1");
    assert.equal(
      readerMocks.listAgentComponentsLocal.mock.calls[0]?.[3],
      SYNC_SOURCE_MARK
    );
    await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData
    )(EVENT, {});
    assert.equal(
      readerMocks.agentComponentsPageDataLocal.mock.calls[0]?.[2],
      "target-1"
    );
  });

  it("passes null when the option is absent or returns null", async () => {
    register(undefined);
    await registeredInvokeHandler(SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list)(
      EVENT,
      {}
    );
    await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData
    )(EVENT, {});
    assert.equal(readerMocks.listAgentComponentsLocal.mock.calls[0]?.[2], null);
    assert.equal(
      readerMocks.agentComponentsPageDataLocal.mock.calls[0]?.[2],
      null
    );
  });
});

describe("version-usage channel", () => {
  it("returns null for a missing or empty slug without reading", async () => {
    register(() => null);
    const handler = registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage
    );
    assert.equal(await handler(EVENT, "", ["a"]), null);
    assert.equal(await handler(EVENT, 5, ["a"]), null);
    assert.equal(
      readerMocks.readAgentComponentVersionUsageLocal.mock.calls.length,
      0
    );
  });

  it("keeps only non-empty string hashes", async () => {
    register(() => null);
    await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage
    )(EVENT, "slug-a", ["h1", "", 7, null, "h2"]);
    assert.deepEqual(
      readerMocks.readAgentComponentVersionUsageLocal.mock.calls[0]?.[0],
      {
        prisma: PRISMA,
        slug: "slug-a",
        versionHashes: ["h1", "h2"],
        sessionSource: SYNC_SOURCE_MARK,
      }
    );
  });

  it("treats a non-array hash list as empty", async () => {
    register(() => null);
    await registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage
    )(EVENT, "slug-a", "h1");
    assert.deepEqual(
      readerMocks.readAgentComponentVersionUsageLocal.mock.calls[0]?.[0],
      {
        prisma: PRISMA,
        slug: "slug-a",
        versionHashes: [],
        sessionSource: SYNC_SOURCE_MARK,
      }
    );
  });

  it("accepts exactly the cap and rejects one past it", async () => {
    register(() => null);
    const handler = registeredInvokeHandler(
      SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage
    );
    const atCap = Array.from(
      { length: MAX_VERSION_USAGE_ENTRIES },
      (_v, i) => `h${i}`
    );
    await handler(EVENT, "slug-a", atCap);
    assert.equal(
      readerMocks.readAgentComponentVersionUsageLocal.mock.calls.length,
      1
    );
    await assert.rejects(
      Promise.resolve(handler(EVENT, "slug-a", [...atCap, "extra"])),
      {
        message: `At most ${MAX_VERSION_USAGE_ENTRIES} versions may be read at once.`,
      }
    );
    assert.equal(
      readerMocks.readAgentComponentVersionUsageLocal.mock.calls.length,
      1
    );
  });
});

function register(getComputeTargetId: (() => string | null) | undefined): void {
  const withDb: WithDb =
    (handler) =>
    async (_event, ...args) =>
      await handler(AGENT_DATABASE, ...args);
  const withPrisma: WithPrisma =
    (handler) =>
    async (_event, ...args) =>
      await handler(PRISMA, ...args);
  const options: Partial<AgentDashboardDesignSystemRuntimeOptions> = {
    getWindow: () => null,
    isTrustedSender: () => true,
  };
  if (getComputeTargetId) {
    options.getComputeTargetId = getComputeTargetId;
  }
  registerComponentAnalyticsIpcHandlers({
    withDb,
    withPrisma,
    options: options as AgentDashboardDesignSystemRuntimeOptions,
  });
}

function readListTarget(value: unknown): unknown {
  if (typeof value === "object" && value !== null && "target" in value) {
    return value.target;
  }
  return undefined;
}
