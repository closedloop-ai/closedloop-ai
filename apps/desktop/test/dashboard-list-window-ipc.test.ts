import assert from "node:assert/strict";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import type { WithDb } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

const TRUSTED_EVENT = { sender: {} };

let mock: ElectronModuleMock;
let registerLocalDashboardReadIpcHandlers: (deps: { withDb: WithDb }) => void;

beforeAll(async () => {
  mock = registerElectronModuleMock();
  const local = await import(
    "../src/main/dashboard/agent-dashboard-local-read-ipc.js"
  );
  registerLocalDashboardReadIpcHandlers =
    local.registerLocalDashboardReadIpcHandlers as typeof registerLocalDashboardReadIpcHandlers;
});

afterAll(() => {
  mock.deregister();
});

afterEach(() => {
  resetElectronModuleStub();
});

function makeRecordingWithDb(): {
  withDb: WithDb;
  received: () => unknown[];
} {
  const received: unknown[] = [];
  const record = (opts: unknown) => {
    received.push(opts);
    return Promise.resolve([]);
  };
  const agentDatabase = {
    dashboard: { getPlans: record, getPullRequests: record },
  } as unknown as DbHostAgentDatabase;
  const withDb: WithDb =
    (handler) =>
    (_event, ...args) =>
      Promise.resolve(handler(agentDatabase, ...args));
  return { withDb, received: () => received };
}

describe("the paged dashboard channels forward the renderer's window", () => {
  for (const channel of [
    "desktop:db:get-plans",
    "desktop:db:get-pull-requests",
  ]) {
    it(`${channel} passes limit/offset through to the store`, async () => {
      const { withDb, received } = makeRecordingWithDb();
      registerLocalDashboardReadIpcHandlers({ withDb });

      await registeredInvokeHandler(channel)(TRUSTED_EVENT, {
        limit: 5,
        offset: 10,
      });

      assert.deepEqual(received(), [{ limit: 5, offset: 10 }]);
    });

    it(`${channel} degrades a non-numeric window to the default`, async () => {
      const { withDb, received } = makeRecordingWithDb();
      registerLocalDashboardReadIpcHandlers({ withDb });

      await registeredInvokeHandler(channel)(TRUSTED_EVENT, {
        limit: "100000",
        offset: null,
      });
      await registeredInvokeHandler(channel)(TRUSTED_EVENT);

      assert.deepEqual(received(), [
        { limit: undefined, offset: undefined },
        { limit: undefined, offset: undefined },
      ]);
    });
  }
});
