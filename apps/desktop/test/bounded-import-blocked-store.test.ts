import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "vitest";
import { importSessionBounded } from "../src/main/collectors/engine/bounded-import-session.js";
import type { Importer } from "../src/main/dashboard/agent-dashboard-db-types.js";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  type DbHostInvokeDeps,
  dispatchDbHostInvoke,
} from "../src/main/database/db-host/db-host-invoke-dispatch.js";
import { createDbHostOpLanes } from "../src/main/database/db-host/db-host-op-lanes.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import { createWriteDispatchMirror } from "../src/main/database/db-host/write-dispatch-mirror.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
  WriteQueueTaskPhase,
} from "../src/main/database/write-queue.js";
import type { DbHostChildListenerArgs } from "./db-host-fake-child-support.js";
import { deferred } from "./deferred.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const TIMEOUT_MS = 1000;
const HARNESS = "claude";
const SOURCE = "/tmp/source.jsonl";
const SESSION_ID = "queued-behind-a-blocked-store";
const REARM_LOG_PATTERN = /without its write dispatching/;
const UNMARKED_LOG_PATTERN = /left unmarked/;

const UNANSWERED_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Absent,
  taskSeq: null,
};

type BlockedStoreHarness = {
  client: DbHostClient;
  importerWith: (importSession: Importer["importSession"]) => Importer;
  forwardedToStore: string[];
  observe: (phase: WriteQueueTaskPhase, taskSeq: number) => void;
  dispose: () => void;
};

function blockedStoreHarness(): BlockedStoreHarness {
  const forwardedToStore: string[] = [];
  const mirror = createWriteDispatchMirror();
  const lanes = createDbHostOpLanes();
  let messageListener: ((message: unknown) => void) | undefined;

  const deps = (id: number): DbHostInvokeDeps => ({
    lanes,
    isOpen: () => true,
    runOnStore: (op: string) => {
      forwardedToStore.push(op);
      return new Promise<unknown>(() => undefined);
    },
    probeUndispatchedWrite: (token: string) => mirror.probe(token),
    getInsights: () =>
      Promise.reject(new Error("no insights op in this suite")),
    deliver: (value: unknown) =>
      messageListener?.({
        kind: DbHostResponseKind.Result,
        id,
        ok: true,
        value,
      }),
  });

  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage(message: {
      kind: string;
      id?: number;
      op?: string;
      args?: unknown[];
    }) {
      if (message.kind === DbHostRequestKind.Init) {
        messageListener?.({ kind: DbHostResponseKind.Ready, id: message.id });
        return;
      }
      if (message.kind !== DbHostRequestKind.Invoke) {
        return;
      }
      const id = message.id ?? 0;
      dispatchDbHostInvoke(
        message.op ?? "",
        message.args ?? [],
        deps(id)
      ).catch((error: unknown) =>
        messageListener?.({
          kind: DbHostResponseKind.Result,
          id,
          ok: false,
          error: { message: String(error) },
        })
      );
    },
    kill() {},
  };

  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog: () => undefined,
    fork: () => child,
  });

  const proxied = createDbHostAgentDatabase(client).importer;

  return {
    client,
    importerWith: (importSession) => ({
      importSession,
      hasUndispatchedWrite: (sessionId) =>
        proxied.hasUndispatchedWrite?.(sessionId) ?? UNANSWERED_PROBE,
      cancelInFlightWrite: (sessionId, reason) =>
        proxied.cancelInFlightWrite?.(sessionId, reason) ??
        WriteQueueCancelOutcome.None,
    }),
    forwardedToStore,
    observe: (phase, taskSeq) => mirror.observe(SESSION_ID, phase, taskSeq),
    dispose: () => {
      client.close().catch(() => undefined);
    },
  };
}

beforeEach(() => {
  nodeTestTimers.enable(["setTimeout"]);
});

afterEach(() => {
  nodeTestTimers.reset();
});

test("ISS-7256 (whitlockk): the re-arm arrives over the proxy while the store thread is blocked", async () => {
  const harness = blockedStoreHarness();
  await harness.client.start({ dataDir: "/tmp/agent-dashboard" });

  harness.observe(WriteQueueTaskPhase.Queued, 9);

  const wedged = deferred<never>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    harness.importerWith(() => wedged.promise),
    (message) => logs.push(message),
    makeSession({ sessionId: SESSION_ID }),
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );

  nodeTestTimers.tick(TIMEOUT_MS);
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.deepEqual(
    logs.filter((message) => REARM_LOG_PATTERN.test(message)).length,
    1,
    "the bound was granted more waiting — the answer reached it with the store blocked"
  );
  assert.equal(
    logs.filter((message) => UNMARKED_LOG_PATTERN.test(message)).length,
    0,
    "and the source was NOT skipped, which is the ISS-7256 defect"
  );
  assert.deepEqual(
    harness.forwardedToStore,
    [],
    "nothing was forwarded: an op that reached the blocked store could not have answered"
  );

  pending.catch(() => undefined);
  harness.dispose();
});

test("ISS-7256: over the same proxy, a DISPATCHED write is not granted a re-arm", async () => {
  const harness = blockedStoreHarness();
  await harness.client.start({ dataDir: "/tmp/agent-dashboard" });

  harness.observe(WriteQueueTaskPhase.Queued, 9);
  harness.observe(WriteQueueTaskPhase.Dispatched, 9);

  const wedged = deferred<never>();
  const logs: string[] = [];
  const pending = importSessionBounded(
    harness.importerWith(() => wedged.promise),
    (message) => logs.push(message),
    makeSession({ sessionId: SESSION_ID }),
    HARNESS,
    SOURCE,
    TIMEOUT_MS
  );

  nodeTestTimers.tick(TIMEOUT_MS);
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  assert.equal(
    logs.filter((message) => REARM_LOG_PATTERN.test(message)).length,
    0,
    "this session's own write held the writer, so it earns nothing"
  );

  pending.catch(() => undefined);
  harness.dispose();
});
