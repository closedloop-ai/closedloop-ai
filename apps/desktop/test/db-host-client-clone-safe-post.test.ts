import assert from "node:assert/strict";
import { test } from "vitest";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  DB_HOST_DATA_CLONE_ERROR_NAME,
  DbHostRequestKind,
  DbHostResponseKind,
  isDbHostDataCloneError,
} from "../src/main/database/db-host/db-host-protocol.js";
import type {
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";

const ADVANCE_SYNC_STATE_OP_RE = /syncSource\.advanceSyncState/;

function makeDataCloneError(): Error {
  const error = new Error("An object could not be cloned.");
  error.name = "DataCloneError";
  return error;
}

function makeFakeChild(throwCloneOnOp?: string) {
  const posted: { kind: string; id?: number; op?: string }[] = [];
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: { kind: string; id?: number; op?: string }) {
      if (
        throwCloneOnOp &&
        message.kind === DbHostRequestKind.Invoke &&
        message.op === throwCloneOnOp
      ) {
        throw makeDataCloneError();
      }
      posted.push(message);
    },
    kill() {},
  };
  return {
    child,
    posted,
    ready() {
      const initId = posted.find((m) => m.kind === DbHostRequestKind.Init)?.id;
      messageListener?.({ kind: DbHostResponseKind.Ready, id: initId });
    },
    resolveLastInvoke(value: unknown) {
      const invokeId = posted
        .filter((m) => m.kind === DbHostRequestKind.Invoke)
        .at(-1)?.id;
      messageListener?.({
        kind: DbHostResponseKind.Result,
        id: invokeId,
        ok: true,
        value,
      });
    },
  };
}

type FakeChild = ReturnType<typeof makeFakeChild>;

async function waitForInvokeCount(
  fake: FakeChild,
  count: number,
  maxTurns = 50
): Promise<void> {
  for (let turn = 0; turn < maxTurns; turn++) {
    const posted = fake.posted.filter(
      (m) => m.kind === DbHostRequestKind.Invoke
    ).length;
    if (posted >= count) {
      return;
    }
    await Promise.resolve();
  }
  throw new Error(
    `expected ${count} posted invoke(s) within the microtask bound; the client never posted them`
  );
}

async function startClientOver(fake: FakeChild): Promise<{
  client: DbHostClient;
  logs: string[];
}> {
  const logs: string[] = [];
  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog: (message) => logs.push(message),
    fork: () => fake.child,
  });
  const started = client.start({ dataDir: "/tmp/agent-dashboard" });
  fake.ready();
  await started;
  return { client, logs };
}

test("invoke() rejects with a typed DbHostDataCloneError when postMessage throws (no unhandled rejection)", async () => {
  const fake = makeFakeChild("syncSource.advanceSyncState");
  const { client } = await startClientOver(fake);

  const rejected = await client
    .invoke("syncSource.advanceSyncState", ["src", { bad: () => undefined }])
    .then(
      () => ({ ok: true }) as const,
      (error: unknown) => ({ ok: false, error }) as const
    );

  assert.equal(rejected.ok, false, "the clone failure must reject the invoke");
  assert.ok(
    rejected.ok === false && isDbHostDataCloneError(rejected.error),
    "the rejection must be the typed DbHostDataCloneError"
  );
  const error = rejected.ok === false ? (rejected.error as Error) : null;
  assert.equal(error?.name, DB_HOST_DATA_CLONE_ERROR_NAME);
  assert.match(String(error?.message), ADVANCE_SYNC_STATE_OP_RE);
});

test("a clone failure does not tear down the client — a later clone-safe invoke still resolves", async () => {
  const fake = makeFakeChild("syncSource.advanceSyncState");
  const { client } = await startClientOver(fake);

  await client
    .invoke("syncSource.advanceSyncState", ["src", { bad: () => undefined }])
    .catch(() => undefined);

  const next = client.invoke("sessions.count", []);
  await waitForInvokeCount(fake, 1);
  fake.resolveLastInvoke(42);
  assert.equal(await next, 42);
});

test("pending correlation is cleaned up after a clone failure (no leaked entry)", async () => {
  const fake = makeFakeChild("importer.importSession");
  const { client } = await startClientOver(fake);

  assert.equal(
    client.pendingRequestCount,
    0,
    "no pending entries should remain after start()"
  );

  await client
    .invoke("importer.importSession", [{ method: () => undefined }])
    .catch(() => undefined);

  assert.equal(
    client.pendingRequestCount,
    0,
    "the clone-failed invoke must not leave a leaked pending entry"
  );

  const next = client.invoke("sessions.getAll", []);
  await waitForInvokeCount(fake, 1);
  fake.resolveLastInvoke(["row"]);
  assert.deepEqual(await next, ["row"]);
  assert.equal(
    client.pendingRequestCount,
    0,
    "the resolved invoke must also clean up its pending entry"
  );
});
