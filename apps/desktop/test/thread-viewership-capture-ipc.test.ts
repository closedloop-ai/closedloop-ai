import assert from "node:assert/strict";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import type { WithDb } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import { DB_HOST_STORE_OP_PREFIX } from "../src/main/database/db-host/db-host-store-op-registry.js";
import { SESSION_VIEWERSHIP_RECORD_STORE_OP } from "../src/main/database/session-viewership-store.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { THREAD_VIEWED_CHANNEL } from "../src/shared/thread-viewership-contract.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";

const TRUSTED_EVENT = { sender: {} };
const SESSION_ID = "iss7830-captured-thread";
const CAPTURE_CLOCK = new Date("2026-08-24T10:00:00.000Z");

type StoreOpCall = { name: string; args: unknown[] | undefined };

let mock: ElectronModuleMock;
let registerSessionViewershipIpcHandlers: (deps: {
  withDb: WithDb;
  invokeStoreOp: InvokeStoreOp;
  now?: () => Date;
  isEnabled?: () => boolean;
}) => void;

beforeAll(async () => {
  mock = registerElectronModuleMock();
  const registrar = await import(
    "../src/main/dashboard/agent-dashboard-session-viewership-ipc.js"
  );
  registerSessionViewershipIpcHandlers =
    registrar.registerSessionViewershipIpcHandlers as typeof registerSessionViewershipIpcHandlers;
});

afterAll(() => {
  mock.deregister();
});

afterEach(() => {
  resetElectronModuleStub();
});

const passthroughWithDb: WithDb =
  (handler) =>
  (_event, ...args) =>
    Promise.resolve(handler({} as DbHostAgentDatabase, ...args));

function registerWithRecorder(
  options: { enabled?: boolean; storeAnswer?: unknown; storeError?: Error } = {}
): () => StoreOpCall[] {
  const calls: StoreOpCall[] = [];
  registerSessionViewershipIpcHandlers({
    withDb: passthroughWithDb,
    invokeStoreOp: (name, args) => {
      calls.push({ name, args });
      if (options.storeError) {
        return Promise.reject(options.storeError);
      }
      return Promise.resolve(options.storeAnswer ?? true);
    },
    now: () => CAPTURE_CLOCK,
    isEnabled: () => options.enabled ?? true,
  });
  return () => calls;
}

describe("ISS-7830: the capture channel reaches the writer", () => {
  it("forwards the session id and a stamped instant to the store op", async () => {
    const calls = registerWithRecorder();
    const result = await registeredInvokeHandler(THREAD_VIEWED_CHANNEL)(
      TRUSTED_EVENT,
      SESSION_ID
    );

    assert.deepEqual(calls(), [
      {
        name: `${DB_HOST_STORE_OP_PREFIX}${SESSION_VIEWERSHIP_RECORD_STORE_OP}`,
        args: [SESSION_ID, CAPTURE_CLOCK.toISOString()],
      },
    ]);
    assert.deepEqual(result, { recorded: true });
  });

  it("refuses a malformed id and says so, rather than reporting it recorded", async () => {
    const calls = registerWithRecorder();
    const handler = registeredInvokeHandler(THREAD_VIEWED_CHANNEL);

    for (const malformed of [undefined, null, "", 42, { id: SESSION_ID }]) {
      assert.deepEqual(await handler(TRUSTED_EVENT, malformed), {
        recorded: false,
      });
    }
    assert.deepEqual(calls(), [], "no malformed id may reach the writer");
  });

  it("reports what the writer answered, not that the message was sent", async () => {
    const calls = registerWithRecorder({ storeAnswer: false });
    const result = await registeredInvokeHandler(THREAD_VIEWED_CHANNEL)(
      TRUSTED_EVENT,
      SESSION_ID
    );

    assert.equal(calls().length, 1, "the op was still called");
    assert.deepEqual(result, { recorded: false });
  });

  it("propagates the same SQLITE_CONSTRAINT rejection after one canonical store call", async () => {
    const storeError = new Error(
      "SQLITE_CONSTRAINT: session_viewership session_id foreign key"
    );
    storeError.name = "SQLITE_CONSTRAINT";
    const calls = registerWithRecorder({ storeError });

    await assert.rejects(
      () =>
        Promise.resolve(
          registeredInvokeHandler(THREAD_VIEWED_CHANNEL)(
            TRUSTED_EVENT,
            SESSION_ID
          )
        ),
      (error: unknown) => error === storeError
    );
    assert.deepEqual(calls(), [
      {
        name: `${DB_HOST_STORE_OP_PREFIX}${SESSION_VIEWERSHIP_RECORD_STORE_OP}`,
        args: [SESSION_ID, CAPTURE_CLOCK.toISOString()],
      },
    ]);
  });

  it("records nothing while the Labs gate is off", async () => {
    const calls = registerWithRecorder({ enabled: false });
    const result = await registeredInvokeHandler(THREAD_VIEWED_CHANNEL)(
      TRUSTED_EVENT,
      SESSION_ID
    );

    assert.deepEqual(calls(), [], "a closed gate must not reach the writer");
    assert.deepEqual(result, { recorded: false });
  });
});
