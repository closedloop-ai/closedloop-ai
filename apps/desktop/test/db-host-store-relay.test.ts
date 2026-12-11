import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createSourceFile,
  isImportDeclaration,
  isStringLiteral,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, it } from "vitest";
import { ATTRIBUTION_EVIDENCE_RESEND_STORE_OP } from "../src/main/database/attribution-evidence-resend-contract.js";
import { HEAVY_STORE_OPS } from "../src/main/database/db-host/db-host-op-lanes.js";
import {
  type DbHostResponse,
  DbHostResponseKind,
  isDbHostResponse,
} from "../src/main/database/db-host/db-host-protocol.js";
import { DB_HOST_STORE_OP_PREFIX } from "../src/main/database/db-host/db-host-store-op-registry.js";
import { createDbHostStoreRelay } from "../src/main/database/db-host/db-host-store-relay.js";
import {
  createDbStoreClient,
  type DbStoreWorkerHandle,
  serializedDbStoreError,
} from "../src/main/database/db-host/db-store-client.js";
import {
  heavyDeadlineOps,
  STORE_HEAVY_DEADLINE_MS,
  STORE_INVOKE_DEADLINE_MS,
  storeExecuteDeadlineMs,
} from "../src/main/database/db-host/db-store-deadlines.js";
import {
  type DbStoreRequest,
  type DbStoreResponse,
  DbStoreResponseKind,
  isDbStoreResponse,
} from "../src/main/database/db-host/db-store-protocol.js";
import { TRANSACTION_TIMEOUT_MS } from "../src/main/database/prisma-client.js";
import { WriteQueueTaskPhase } from "../src/main/database/write-queue.js";
import { MigrationRefusalKind } from "../src/main/lifecycle/migration-refusal.js";
import { StorageExhaustionReason } from "../src/shared/storage-exhaustion.js";

const TELEMETRY_EVENT = {
  severity: "warn",
  category: "desktop.shutdown_failed",
  message: "store thread said something worth reporting",
} as const;

type WorkerListeners = {
  message?: (value: unknown) => void;
  error?: (error: Error) => void;
  exit?: (code: number) => void;
};

type FakeWorker = DbStoreWorkerHandle & {
  sent: DbStoreRequest[];
  terminations: number;
  emit: (message: DbStoreResponse) => void;
  emitExit: (code: number) => void;
};

function makeFakeWorker(): FakeWorker {
  const listeners: WorkerListeners = {};
  const worker: FakeWorker = {
    sent: [],
    terminations: 0,
    on(
      event: "message" | "error" | "exit",
      listener: (payload: never) => void
    ) {
      Reflect.set(listeners, event, listener);
      return worker;
    },
    postMessage(message: DbStoreRequest) {
      worker.sent.push(message);
    },
    terminate() {
      worker.terminations += 1;
      return Promise.resolve(0);
    },
    emit(message: DbStoreResponse) {
      listeners.message?.(message);
    },
    emitExit(code: number) {
      listeners.exit?.(code);
    },
  } as FakeWorker;
  return worker;
}

type Harness = {
  worker: FakeWorker;
  client: ReturnType<typeof createDbStoreClient>;
  posted: DbHostResponse[];
  events: string[];
  deaths: string[];
};

function makeHarness(): Harness {
  const worker = makeFakeWorker();
  const posted: DbHostResponse[] = [];
  const events: string[] = [];
  const deaths: string[] = [];
  const client = createDbStoreClient({
    ...createDbHostStoreRelay({
      post: (message) => {
        posted.push(message);
        events.push(`post:${message.kind}`);
      },
      onCommittedWrite: () => events.push("epoch-bump"),
      onWriteTask: (token, phase, taskSeq) =>
        events.push(`write-task:${token}:${phase}:${taskSeq}`),
      onDeath: (reason) => deaths.push(reason),
    }),
    createWorker: () => worker,
  });
  return {
    worker,
    client,
    posted,
    events,
    deaths,
  };
}

async function opened(harness: Harness): Promise<void> {
  const open = harness.client.open({ dataDir: "/tmp/db-store-relay-test" });
  harness.worker.emit({ kind: DbStoreResponseKind.Opened });
  await open;
  harness.posted.length = 0;
  harness.events.length = 0;
}

const NON_RELAYED_KINDS: Readonly<Record<string, string>> = {
  [DbStoreResponseKind.Opened]: "correlated reply, settled by the client",
  [DbStoreResponseKind.Result]: "correlated reply, settled by the client",
  [DbStoreResponseKind.Closed]: "correlated reply, settled by the client",
  [DbStoreResponseKind.Heap]:
    "consumed by the client; main's contract carries a pressure LEVEL, not raw bytes (ISS-4823)",
  [DbStoreResponseKind.CommittedWrite]:
    "applied to the dispatcher's insights cache; nothing is posted onward",
  [DbStoreResponseKind.WriteTask]:
    "recorded in the dispatcher's write-dispatch mirror (ISS-7256); main reads it back through the ordinary `importer.hasUndispatchedWrite` op rather than as a push",
};

const STORE_WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-store-worker.ts"
);
const STORE_PROTOCOL_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-store-protocol.ts"
);

function importsOf(file: string): { value: string[]; type: string[] } {
  const source = createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const value: string[] = [];
  const type: string[] = [];
  for (const statement of source.statements) {
    if (!isImportDeclaration(statement)) {
      continue;
    }
    const specifier = statement.moduleSpecifier;
    if (!isStringLiteral(specifier)) {
      continue;
    }
    const clause = statement.importClause;
    const wholeClauseIsType =
      clause?.isTypeOnly === true ||
      (clause?.namedBindings !== undefined &&
        "elements" in clause.namedBindings &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every(
          (element) => element.isTypeOnly === true
        ));
    (wholeClauseIsType ? type : value).push(specifier.text);
  }
  return { value, type };
}

describe("ISS-8246 M1: the store-thread relay", () => {
  it("delivers every worker-origin notification to main, verbatim", async () => {
    const harness = makeHarness();
    await opened(harness);

    harness.worker.emit({
      kind: DbStoreResponseKind.Emit,
      sessionId: "session-1",
    });
    harness.worker.emit({
      kind: DbStoreResponseKind.SessionTerminal,
      sessionId: "session-2",
      status: "inactive",
    });
    harness.worker.emit({
      kind: DbStoreResponseKind.Log,
      message: "store said something",
    });
    harness.worker.emit({
      kind: DbStoreResponseKind.DurableLog,
      level: "warn",
      line: "a durable line",
    });
    harness.worker.emit({
      kind: DbStoreResponseKind.Telemetry,
      event: TELEMETRY_EVENT,
    });

    assert.deepEqual(harness.posted, [
      { kind: DbHostResponseKind.Emit, sessionId: "session-1" },
      {
        kind: DbHostResponseKind.SessionTerminal,
        sessionId: "session-2",
        status: "inactive",
      },
      { kind: DbHostResponseKind.Log, message: "store said something" },
      {
        kind: DbHostResponseKind.DurableLog,
        level: "warn",
        line: "a durable line",
      },
      {
        kind: DbHostResponseKind.Telemetry,
        event: TELEMETRY_EVENT,
      },
    ]);

    for (const message of harness.posted) {
      assert.ok(
        isDbHostResponse(message),
        `relayed ${message.kind} would be refused at the main-process boundary`
      );
    }
  });

  it("routes a write-queue transition to the dispatcher's mirror, not to main", async () => {
    const harness = makeHarness();
    await opened(harness);
    harness.worker.emit({
      kind: DbStoreResponseKind.WriteTask,
      token: "session-1",
      phase: WriteQueueTaskPhase.Queued,
      taskSeq: 9,
    });
    assert.deepEqual(harness.events, ["write-task:session-1:queued:9"]);
    assert.deepEqual(
      harness.posted,
      [],
      "nothing is forwarded to main; main asks for it through the importer op"
    );
  });

  it("leaves no inner response kind unaccounted for", () => {
    const relayed = new Set<string>([
      DbStoreResponseKind.Emit,
      DbStoreResponseKind.SessionTerminal,
      DbStoreResponseKind.Log,
      DbStoreResponseKind.DurableLog,
      DbStoreResponseKind.Telemetry,
    ]);
    const unaccounted = Object.values(DbStoreResponseKind).filter(
      (kind) => !(relayed.has(kind) || kind in NON_RELAYED_KINDS)
    );
    assert.deepEqual(
      unaccounted,
      [],
      `These inner response kinds are neither relayed to main nor declared as correlated/consumed, so nothing proves they reach anyone: ${unaccounted.join(", ")}`
    );
  });

  it("applies the epoch bump BEFORE the write's own result", async () => {
    const harness = makeHarness();
    await opened(harness);

    const write = harness.client
      .execute("importer.importSession", [])
      .then(() => harness.events.push("write-resolved"));

    harness.worker.emit({ kind: DbStoreResponseKind.CommittedWrite });
    assert.deepEqual(harness.events, ["epoch-bump"]);

    harness.worker.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: undefined,
    });
    await write;

    assert.deepEqual(harness.events, ["epoch-bump", "write-resolved"]);
  });

  it("carries a migration refusal across the hop WITHOUT restarting", async () => {
    const harness = makeHarness();
    const open = harness.client.open({ dataDir: "/tmp/db-store-relay-test" });
    harness.worker.emit({
      kind: DbStoreResponseKind.Opened,
      error: {
        message: "database is ahead of this app build",
        name: "DesktopMigrationError",
        refusalKind: MigrationRefusalKind.Downgrade,
      },
    });

    const error = await open.then(
      () => null,
      (rejection: unknown) => rejection
    );
    assert.ok(error, "open must reject on a refusal");
    assert.equal(
      serializedDbStoreError(error)?.refusalKind,
      MigrationRefusalKind.Downgrade
    );
    assert.deepEqual(harness.deaths, []);
    assert.equal(harness.worker.terminations, 0);
  });

  it("carries a disk-full verdict on an op error", async () => {
    const harness = makeHarness();
    await opened(harness);

    const op = harness.client.execute("sessions.getAll", []);
    harness.worker.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: false,
      error: {
        message: "database or disk is full",
        storageExhaustionReason: StorageExhaustionReason.SqliteFull,
      },
    });

    const error = await op.then(
      () => null,
      (rejection: unknown) => rejection
    );
    assert.equal(
      serializedDbStoreError(error)?.storageExhaustionReason,
      StorageExhaustionReason.SqliteFull
    );
  });

  it("reports a store-thread exit as a death, and a terminate as not one", async () => {
    const crashed = makeHarness();
    await opened(crashed);
    const inFlight = crashed.client.execute("sessions.getAll", []);
    crashed.worker.emitExit(5);
    await assert.rejects(() => inFlight);
    assert.equal(crashed.deaths.length, 1);

    const closing = makeHarness();
    await opened(closing);
    await closing.client.terminate();
    closing.worker.emitExit(0);
    assert.deepEqual(closing.deaths, []);
  });

  it("refuses a corrupt Heap payload at the boundary", () => {
    assert.ok(
      isDbStoreResponse({
        kind: DbStoreResponseKind.Heap,
        heapUsed: 1024,
        rss: 2048,
      })
    );
    for (const bad of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      1e300,
      Number.MAX_VALUE,
    ]) {
      assert.equal(
        isDbStoreResponse({
          kind: DbStoreResponseKind.Heap,
          heapUsed: bad,
          rss: 2048,
        }),
        false,
        `heapUsed=${bad} must be refused at the boundary`
      );
      assert.equal(
        isDbStoreResponse({
          kind: DbStoreResponseKind.Heap,
          heapUsed: 1024,
          rss: bad,
        }),
        false,
        `rss=${bad} must be refused at the boundary`
      );
    }
  });

  it("refuses a malformed payload on every kind that carries one", () => {
    const malformed: readonly Record<string, unknown>[] = [
      { kind: DbStoreResponseKind.Result, ok: true },
      { kind: DbStoreResponseKind.Result, id: "1", ok: true },
      { kind: DbStoreResponseKind.Result, id: 1.5, ok: true },
      { kind: DbStoreResponseKind.Result, id: -1, ok: true },
      { kind: DbStoreResponseKind.Result, id: 1 },
      { kind: DbStoreResponseKind.Result, id: 1, ok: "yes" },
      { kind: DbStoreResponseKind.Emit },
      { kind: DbStoreResponseKind.Emit, sessionId: "" },
      { kind: DbStoreResponseKind.Emit, sessionId: 7 },
      { kind: DbStoreResponseKind.SessionTerminal, sessionId: "s" },
      { kind: DbStoreResponseKind.SessionTerminal, status: "inactive" },
      { kind: DbStoreResponseKind.Log },
      { kind: DbStoreResponseKind.Log, message: 7 },
      { kind: DbStoreResponseKind.DurableLog, level: "warn" },
      { kind: DbStoreResponseKind.Telemetry },
      { kind: DbStoreResponseKind.Telemetry, event: "not an object" },
      { kind: "store-not-a-kind" },
      { kind: 7 },
      {},
    ];
    for (const message of malformed) {
      assert.equal(
        isDbStoreResponse(message),
        false,
        `must be refused: ${JSON.stringify(message)}`
      );
    }

    const wellFormed: readonly Record<string, unknown>[] = [
      { kind: DbStoreResponseKind.Result, id: 0, ok: true, value: null },
      { kind: DbStoreResponseKind.Result, id: 3, ok: false, error: {} },
      { kind: DbStoreResponseKind.Emit, sessionId: "s" },
      { kind: DbStoreResponseKind.SessionTerminal, sessionId: "s", status: "" },
      { kind: DbStoreResponseKind.Log, message: "" },
      { kind: DbStoreResponseKind.DurableLog, level: "warn", line: "x" },
      { kind: DbStoreResponseKind.Telemetry, event: TELEMETRY_EVENT },
      { kind: DbStoreResponseKind.Opened },
      { kind: DbStoreResponseKind.Closed },
      { kind: DbStoreResponseKind.CommittedWrite },
    ];
    for (const message of wellFormed) {
      assert.ok(
        isDbStoreResponse(message),
        `must be accepted: ${JSON.stringify(message)}`
      );
    }
  });

  it("does not settle a pending op from a malformed result, and says so", async () => {
    const harness = makeHarness();
    await opened(harness);

    let settled = false;
    const op = harness.client
      .execute("sessions.getAll", [])
      .then(() => {
        settled = true;
      })
      .catch(() => {
        settled = true;
      });

    harness.worker.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      value: { rows: "arbitrary" },
    } as never);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false, "a malformed result must not settle the op");
    assert.ok(
      harness.posted.some(
        (message) =>
          message.kind === DbHostResponseKind.Log &&
          message.message.includes("malformed")
      ),
      "the refusal must be logged, not silent"
    );

    harness.worker.emit({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: true,
      value: null,
    });
    await op;
    assert.equal(settled, true);
  });
  it("folds the store heap sample in, and keeps the last good one", async () => {
    const harness = makeHarness();
    await opened(harness);
    assert.equal(harness.client.latestStoreMemory(), null);
    harness.worker.emit({
      kind: DbStoreResponseKind.Heap,
      heapUsed: 3_000_000,
      rss: 9_000_000,
    });
    assert.deepEqual(harness.client.latestStoreMemory(), {
      heapUsed: 3_000_000,
      rss: 9_000_000,
    });

    for (const bad of [-1, 1.5, Number.NaN]) {
      harness.worker.emit({
        kind: DbStoreResponseKind.Heap,
        heapUsed: bad,
        rss: 9_000_000,
      });
      assert.deepEqual(
        harness.client.latestStoreMemory(),
        { heapUsed: 3_000_000, rss: 9_000_000 },
        `heapUsed=${bad} must not evict the last good sample`
      );
    }
  });
});

describe("ISS-8246 M1: per-class deadlines", () => {
  it("gives every heavy store op the heavy deadline, by derivation", () => {
    for (const storeKey of HEAVY_STORE_OPS) {
      assert.equal(
        storeExecuteDeadlineMs(`${DB_HOST_STORE_OP_PREFIX}${storeKey}`),
        STORE_HEAVY_DEADLINE_MS,
        `${storeKey} is admission-heavy but would be deadlined as a normal invoke`
      );
    }
  });

  it("gives every declared heavy op the heavy deadline", () => {
    const heavy = heavyDeadlineOps();
    assert.ok(heavy.length > 0);
    for (const op of heavy) {
      assert.equal(
        storeExecuteDeadlineMs(op),
        STORE_HEAVY_DEADLINE_MS,
        `${op} is declared heavy but would be deadlined as a normal invoke`
      );
    }
    for (const op of [
      "importer.importSession",
      `${DB_HOST_STORE_OP_PREFIX}packScanner.run`,
      `${DB_HOST_STORE_OP_PREFIX}${ATTRIBUTION_EVIDENCE_RESEND_STORE_OP}`,
    ]) {
      assert.equal(storeExecuteDeadlineMs(op), STORE_HEAVY_DEADLINE_MS, op);
    }
  });

  it("leaves an ordinary read and an ordinary store op on the invoke budget", () => {
    assert.equal(
      storeExecuteDeadlineMs("sessions.getAll"),
      STORE_INVOKE_DEADLINE_MS
    );
    assert.equal(
      storeExecuteDeadlineMs(
        `${DB_HOST_STORE_OP_PREFIX}packScanner.recentRoots`
      ),
      STORE_INVOKE_DEADLINE_MS
    );
  });

  it("keeps every deadline above the layer it wraps", () => {
    assert.ok(STORE_INVOKE_DEADLINE_MS > TRANSACTION_TIMEOUT_MS);
    assert.ok(STORE_HEAVY_DEADLINE_MS > STORE_INVOKE_DEADLINE_MS);
  });
});

describe("ISS-8246 M1: the store worker entry is a bootstrap", () => {
  it("statically imports nothing that can pull in the store graph", () => {
    const { value } = importsOf(STORE_WORKER_PATH);
    assert.deepEqual(
      value.toSorted(),
      ["./db-store-protocol.js", "node:worker_threads"],
      "db-store-worker.ts must reach the store only through a dynamic import inside its try/catch"
    );
  });

  it("keeps the inner protocol runtime-import-free", () => {
    const { value } = importsOf(STORE_PROTOCOL_PATH);
    assert.deepEqual(
      value,
      [],
      "db-store-protocol.ts must use `import type` exclusively; a runtime import here re-opens the crash-loop path db-store-worker.ts avoids"
    );
  });
});
