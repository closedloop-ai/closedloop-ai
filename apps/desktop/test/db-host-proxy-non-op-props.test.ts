import assert from "node:assert/strict";
import { test } from "vitest";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import type { DbHostClient } from "../src/main/database/db-host/db-host-client.js";

type InvokeCall = { op: string; args: unknown[] };

function proxyWithRecorder(): {
  agentDatabase: ReturnType<typeof createDbHostAgentDatabase>;
  calls: InvokeCall[];
} {
  const calls: InvokeCall[] = [];
  const client = {
    invoke: (op: string, args: unknown[]) => {
      calls.push({ op, args });
      return Promise.resolve(undefined);
    },
  } as unknown as DbHostClient;
  return { agentDatabase: createDbHostAgentDatabase(client), calls };
}

test("the proxy does not answer Function.prototype detach methods with an op path", () => {
  const { agentDatabase, calls } = proxyWithRecorder();
  const op = agentDatabase.sessions.count as unknown as Record<string, unknown>;

  assert.equal(op.bind, undefined);
  assert.equal(op.call, undefined);
  assert.equal(op.apply, undefined);
  assert.deepEqual(calls, []);
});

test("detaching a proxy method throws locally instead of posting an uncloneable op", () => {
  const { agentDatabase, calls } = proxyWithRecorder();
  const source = agentDatabase.syncSource as unknown as {
    advanceSyncState: { bind: (thisArg: unknown) => unknown };
  };

  assert.throws(
    () => source.advanceSyncState.bind(source),
    (error: unknown) => error instanceof TypeError
  );
  assert.deepEqual(calls, []);
});

test("the proxy still answers real op paths and forwards args verbatim", async () => {
  const { agentDatabase, calls } = proxyWithRecorder();

  await agentDatabase.sessions.count();
  await agentDatabase.runTokenParityCheck();

  assert.deepEqual(calls, [
    { op: "sessions.count", args: [] },
    { op: "runTokenParityCheck", args: [] },
  ]);
});

test("the proxy stays non-thenable so awaiting a result does not recurse", async () => {
  const { agentDatabase, calls } = proxyWithRecorder();
  const nested = agentDatabase.sessions as unknown as Record<string, unknown>;

  assert.equal(nested.then, undefined);
  assert.equal(nested.catch, undefined);
  assert.equal(nested.finally, undefined);

  assert.equal(await agentDatabase.sessions.count(), undefined);
  assert.deepEqual(calls, [{ op: "sessions.count", args: [] }]);
});
