import assert from "node:assert/strict";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import type { IpcMainInvokeHandler } from "./helpers/electron-module-stub.js";
import {
  isTrustedSenderDouble,
  TRUSTED_EVENT,
  UNTRUSTED_EVENT,
  UNTRUSTED_SENDER_ERROR,
} from "./helpers/ipc-registrar.js";

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-main-module-stub.js");
  return { ...stub, default: stub.default };
});

const CHANNEL = "desktop:db:get-sessions";

const SETUP_TIMEOUT_MS = 300_000;

const getAll = vi.fn(() => Promise.resolve([]));
const getAgentDatabase = vi.fn(() =>
  Promise.resolve({ sessions: { getAll } } as unknown as DbHostAgentDatabase)
);

let handler: IpcMainInvokeHandler;
let denyAlwaysHandler: IpcMainInvokeHandler;

beforeAll(async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  stub.resetElectronModuleStub();

  const wrappers = await import(
    "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js"
  );
  const registrar = await import(
    "../src/main/dashboard/agent-dashboard-local-read-ipc.js"
  );

  registrar.registerLocalDashboardReadIpcHandlers({
    withDb: wrappers.createDbIpcHandlerWrappers({
      getAgentDatabase,
      options: runtimeOptions(isTrustedSenderDouble),
    }).withDb,
    invokeStoreOp: noStoreOp,
  });
  handler = stub.registeredInvokeHandler(CHANNEL);

  registrar.registerLocalDashboardReadIpcHandlers({
    withDb: wrappers.createDbIpcHandlerWrappers({
      getAgentDatabase,
      options: runtimeOptions(() => false),
    }).withDb,
    invokeStoreOp: noStoreOp,
  });
  denyAlwaysHandler = stub.registeredInvokeHandler(CHANNEL);
}, SETUP_TIMEOUT_MS);

beforeEach(() => {
  getAll.mockClear();
  getAgentDatabase.mockClear();
});

describe("ISS-7894: withDb denies an untrusted sender on a real desktop:db channel", () => {
  test(`${CHANNEL} never runs its handler body for an untrusted sender, and does for a trusted one`, async () => {
    await expect(handler(UNTRUSTED_EVENT) as Promise<unknown>).rejects.toThrow(
      UNTRUSTED_SENDER_ERROR
    );

    assert.equal(
      getAll.mock.calls.length,
      0,
      "the handler body ran for an untrusted sender — the gate was bypassed"
    );
    assert.equal(
      getAgentDatabase.mock.calls.length,
      0,
      "the database was resolved for an untrusted sender, before any handler could refuse"
    );

    await handler(TRUSTED_EVENT);

    assert.equal(
      getAll.mock.calls.length,
      1,
      "the same handler must run exactly once for a trusted sender"
    );
    assert.equal(getAgentDatabase.mock.calls.length, 1);
  });

  test("a wrapper whose isTrustedSender always refuses denies even a trusted-looking event", async () => {
    await expect(
      denyAlwaysHandler(TRUSTED_EVENT) as Promise<unknown>
    ).rejects.toThrow(UNTRUSTED_SENDER_ERROR);

    assert.equal(getAll.mock.calls.length, 0);
    assert.equal(getAgentDatabase.mock.calls.length, 0);
  });
});

function runtimeOptions(
  isTrustedSender: AgentDashboardDesignSystemRuntimeOptions["isTrustedSender"]
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender,
  } as AgentDashboardDesignSystemRuntimeOptions;
}

function noStoreOp(): Promise<unknown> {
  return Promise.reject(new Error("no store op on this channel"));
}
