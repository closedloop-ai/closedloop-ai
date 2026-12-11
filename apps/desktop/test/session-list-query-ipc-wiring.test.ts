import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { WithDb } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import { createDbIpcHandlerWrappers } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { SHARED_AGENT_SESSIONS_IPC_CHANNELS } from "../src/shared/shared-agent-sessions-contract.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

const OPTIONS = {
  getWindow: () => null,
  isTrustedSender: () => true,
  onTerminalFailure: () => undefined,
  emitIpcPerf: () => undefined,
} as unknown as AgentDashboardDesignSystemRuntimeOptions;

const TRUSTED_EVENT = { sender: {} };
const STORE_PROBE = "iss-9479-store-probe";

const REFUSED = {
  [LIST_QUERY_EXPRESSION_PARAM]: {
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters: [
      {
        field: SessionListField.ProjectIds,
        operator: ListFilterOperator.IsAnyOf,
        values: ["project-1"],
      },
    ],
  },
};
const SERVED = {
  [LIST_QUERY_EXPRESSION_PARAM]: {
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters: [
      {
        field: SessionListField.Repo,
        operator: ListFilterOperator.IsAnyOf,
        values: ["org/repo"],
      },
    ],
  },
};
const REFUSAL_MESSAGE = `list query refused (${ListQueryRefusal.UnsupportedField})`;

const READ_CHANNELS = [
  SHARED_AGENT_SESSIONS_IPC_CHANNELS.list,
  SHARED_AGENT_SESSIONS_IPC_CHANNELS.usage,
  SHARED_AGENT_SESSIONS_IPC_CHANNELS.analytics,
  SHARED_AGENT_SESSIONS_IPC_CHANNELS.pageData,
];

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

describe("Sessions read channels compile listQuery (ISS-9479)", () => {
  it.each(READ_CHANNELS)(
    "%s refuses an expression it cannot serve",
    async (channel) => {
      expect(await readRejection(channel, REFUSED)).toBe(REFUSAL_MESSAGE);
    }
  );

  it.each(READ_CHANNELS)(
    "%s reads a served expression from the store",
    async (channel) => {
      expect(await readRejection(channel, SERVED)).toBe(STORE_PROBE);
    }
  );
});

describe("Sessions listPage channel compiles listQuery (ISS-13034)", () => {
  const LIST_PAGE = SHARED_AGENT_SESSIONS_IPC_CHANNELS.listPage;

  it("answers an expression it cannot serve with a refusal value", async () => {
    expect(await readOutcome(LIST_PAGE, REFUSED)).toEqual({
      resolved: { refused: ListQueryRefusal.UnsupportedField },
    });
  });

  it("reads a served expression from the store", async () => {
    expect(await readOutcome(LIST_PAGE, SERVED)).toEqual({
      rejected: STORE_PROBE,
    });
  });
});

function failingDatabase(): DbHostAgentDatabase {
  const failing = new Proxy(
    {},
    {
      get() {
        throw new Error(STORE_PROBE);
      },
    }
  );
  return { syncSource: failing } as unknown as DbHostAgentDatabase;
}

async function readRejection(
  channel: string,
  request: unknown
): Promise<string> {
  const outcome = await readOutcome(channel, request);
  return "rejected" in outcome ? outcome.rejected : "";
}

async function readOutcome(
  channel: string,
  request: unknown
): Promise<{ resolved: unknown } | { rejected: string }> {
  const withDb = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve(failingDatabase()),
    options: OPTIONS,
  }).withDb;
  registerSharedSessionAndBranchIpcHandlers({
    withDb,
    options: OPTIONS,
  });
  try {
    return {
      resolved: await registeredInvokeHandler(channel)(TRUSTED_EVENT, request),
    };
  } catch (error) {
    return {
      rejected: error instanceof Error ? error.message : String(error),
    };
  }
}
