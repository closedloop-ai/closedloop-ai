import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeapWatchdogOptions } from "../src/main/database/db-host/db-host-memory-watchdog.js";
import {
  type DbHostRequest,
  DbHostRequestKind,
  type DbHostResponse,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type {
  DbStoreClient,
  DbStoreClientDeps,
} from "../src/main/database/db-host/db-store-client.js";
import {
  STORE_OPEN_TIMEOUT_EXIT_CODE,
  STORE_OPEN_TIMEOUT_SIGNATURE,
} from "../src/shared/transient-db-host-error.js";

type FakeClient = {
  [K in keyof DbStoreClient]: ReturnType<typeof vi.fn<DbStoreClient[K]>>;
};

const seams = vi.hoisted(() => ({
  clients: [] as {
    client: unknown;
    deps: unknown;
  }[],
  makeClient: null as null | (() => unknown),
  watchdogOptions: [] as unknown[],
  watchdogStop: vi.fn(),
}));

vi.mock("../src/main/database/db-host/db-store-client.js", async (original) => {
  const actual =
    await original<
      typeof import("../src/main/database/db-host/db-store-client.js")
    >();
  return {
    ...actual,
    createDbStoreClient: (deps: DbStoreClientDeps) => {
      const client = seams.makeClient?.();
      seams.clients.push({ client, deps });
      return client;
    },
  };
});
vi.mock(
  "../src/main/database/db-host/db-host-memory-watchdog.js",
  async (original) => ({
    ...(await original<
      typeof import("../src/main/database/db-host/db-host-memory-watchdog.js")
    >()),
    installProcessCrashLogging: vi.fn(),
    startHeapWatchdog: (options: unknown) => {
      seams.watchdogOptions.push(options);
      return { stop: seams.watchdogStop };
    },
  })
);
vi.mock("../src/main/logging/durable-log-sink.js", () => ({
  routeDurableLogsToSink: vi.fn(),
  writeRelayedDurableLog: vi.fn(),
  writeGatewayLogEntry: vi.fn(),
}));
vi.mock("../src/main/telemetry/telemetry-relay-sink.js", () => ({
  setTelemetryRelaySink: vi.fn(),
  getTelemetryRelaySink: () => null,
}));

const originalParentPort = Object.getOwnPropertyDescriptor(
  process,
  "parentPort"
);

let replies: DbHostResponse[];
let port: EventEmitter & { postMessage: (response: DbHostResponse) => void };
let exitCodes: number[];

function newClient(): FakeClient {
  return {
    open: vi.fn<DbStoreClient["open"]>(() => Promise.resolve()),
    execute: vi.fn<DbStoreClient["execute"]>(() => Promise.resolve("value")),
    cancelRead: vi.fn<DbStoreClient["cancelRead"]>(),
    setIdentity: vi.fn<DbStoreClient["setIdentity"]>(),
    close: vi.fn<DbStoreClient["close"]>(() => Promise.resolve()),
    terminate: vi.fn<DbStoreClient["terminate"]>(() => Promise.resolve()),
    latestStoreMemory: vi.fn<DbStoreClient["latestStoreMemory"]>(() => null),
  };
}

function clientAt(index: number): FakeClient {
  const entry = seams.clients[index];
  if (!entry) {
    throw new Error(`no store client #${index}`);
  }
  return entry.client as FakeClient;
}

function depsAt(index: number): DbStoreClientDeps {
  const entry = seams.clients[index];
  if (!entry) {
    throw new Error(`no store client #${index}`);
  }
  return entry.deps as DbStoreClientDeps;
}

function watchdogAt(index: number): HeapWatchdogOptions {
  return seams.watchdogOptions[index] as HeapWatchdogOptions;
}

function send(request: DbHostRequest | unknown): void {
  port.emit("message", { data: request });
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function init(id = 1): Promise<void> {
  send({ kind: DbHostRequestKind.Init, id, options: { dataDir: "/data" } });
  await settle();
}

beforeEach(async () => {
  replies = [];
  exitCodes = [];
  seams.clients.length = 0;
  seams.watchdogOptions.length = 0;
  seams.watchdogStop.mockReset();
  seams.makeClient = newClient;
  port = Object.assign(new EventEmitter(), {
    postMessage: (response: DbHostResponse) => {
      replies.push(response);
    },
  });
  Object.defineProperty(process, "parentPort", {
    configurable: true,
    value: port,
  });
  vi.spyOn(process, "exit").mockImplementation((code) => {
    exitCodes.push(Number(code));
    return undefined as never;
  });
  vi.resetModules();
  await import("../src/main/database/db-host/db-host-worker.js");
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalParentPort) {
    Object.defineProperty(process, "parentPort", originalParentPort);
  } else {
    Reflect.deleteProperty(process, "parentPort");
  }
});

function nonLogReplies(): DbHostResponse[] {
  return replies.filter((reply) => reply.kind !== DbHostResponseKind.Log);
}

describe("message filter", () => {
  it("ignores a message that is not a db-host request", async () => {
    send({ kind: "nope" });
    send(null);
    await settle();
    expect(replies).toEqual([]);
    expect(seams.clients).toEqual([]);
  });
});

describe("Init", () => {
  it("opens the store, starts the watchdog, and answers Ready", async () => {
    await init(7);
    expect(clientAt(0).open).toHaveBeenCalledWith({ dataDir: "/data" });
    expect(nonLogReplies()).toEqual([
      { kind: DbHostResponseKind.Ready, id: 7 },
    ]);
    expect(watchdogAt(0).snapshotDir).toBe("/data");
  });

  it("feeds the watchdog the max heap of both isolates and this thread's rss", async () => {
    await init();
    const read = watchdogAt(0).readMemoryUsage;
    if (!read) {
      throw new Error("readMemoryUsage not wired");
    }
    const own = process.memoryUsage();
    vi.spyOn(process, "memoryUsage").mockReturnValue({
      ...own,
      heapUsed: 100,
      rss: 5,
    });
    expect(read()).toEqual({ heapUsed: 100, rss: 5 });
    clientAt(0).latestStoreMemory.mockReturnValue({ heapUsed: 900, rss: 1 });
    expect(read()).toEqual({ heapUsed: 900, rss: 5 });
    clientAt(0).latestStoreMemory.mockReturnValue({ heapUsed: 50, rss: 1 });
    expect(read()).toEqual({ heapUsed: 100, rss: 5 });
  });

  it("publishes pressure changes to main", async () => {
    await init();
    watchdogAt(0).onPressureChange?.("high");
    expect(replies.at(-1)).toEqual({
      kind: DbHostResponseKind.MemoryPressure,
      level: "high",
    });
  });

  it("a second Init terminates the first store and replaces the watchdog", async () => {
    await init(1);
    await init(2);
    expect(clientAt(0).terminate).toHaveBeenCalledTimes(1);
    expect(clientAt(1).open).toHaveBeenCalledTimes(1);
    expect(seams.watchdogStop).toHaveBeenCalledTimes(1);
    expect(nonLogReplies()).toEqual([
      { kind: DbHostResponseKind.Ready, id: 1 },
      { kind: DbHostResponseKind.Ready, id: 2 },
    ]);
  });

  it("answers Ready with the error when open fails", async () => {
    seams.makeClient = () => {
      const client = newClient();
      client.open.mockRejectedValue(new Error("migration refused"));
      return client;
    };
    await init(3);
    expect(nonLogReplies()).toEqual([
      {
        kind: DbHostResponseKind.Ready,
        id: 3,
        error: expect.objectContaining({ message: "migration refused" }),
      },
    ]);
    expect(seams.watchdogOptions).toEqual([]);
  });

  it("answers nothing when the open timed out, so main sees the exit", async () => {
    seams.makeClient = () => {
      const client = newClient();
      client.open.mockRejectedValue(
        new Error(`${STORE_OPEN_TIMEOUT_SIGNATURE} 60000ms`)
      );
      return client;
    };
    await init(4);
    expect(nonLogReplies()).toEqual([]);
  });
});

describe("Invoke", () => {
  it("fails with not-initialized before Init", async () => {
    send({
      kind: DbHostRequestKind.Invoke,
      id: 9,
      op: "sessions.getAll",
      args: [],
    });
    await settle();
    expect(nonLogReplies()).toEqual([
      {
        kind: DbHostResponseKind.Result,
        id: 9,
        ok: false,
        error: expect.objectContaining({ message: "db-host not initialized" }),
      },
    ]);
  });

  it("runs the op on the store, forwarding a cancellation token when present", async () => {
    await init();
    send({
      kind: DbHostRequestKind.Invoke,
      id: 10,
      op: "sessions.getAll",
      args: [1],
      cancellationToken: "tok",
    });
    send({
      kind: DbHostRequestKind.Invoke,
      id: 11,
      op: "sessions.getAll",
      args: [2],
    });
    await settle();
    expect(clientAt(0).execute.mock.calls).toEqual([
      ["sessions.getAll", [1], "tok"],
      ["sessions.getAll", [2], undefined],
    ]);
    const results = nonLogReplies().filter(
      (reply) => reply.kind === DbHostResponseKind.Result
    );
    expect(
      results.map(
        (reply) => reply.kind === DbHostResponseKind.Result && reply.id
      )
    ).toEqual([10, 11]);
    expect(
      results.every(
        (reply) => reply.kind === DbHostResponseKind.Result && reply.ok
      )
    ).toBe(true);
  });

  it("answers a failed op with ok:false and the error", async () => {
    await init();
    clientAt(0).execute.mockRejectedValueOnce(new Error("disk gone"));
    send({
      kind: DbHostRequestKind.Invoke,
      id: 12,
      op: "sessions.getAll",
      args: [],
    });
    await settle();
    expect(nonLogReplies().at(-1)).toEqual({
      kind: DbHostResponseKind.Result,
      id: 12,
      ok: false,
      error: expect.objectContaining({ message: "disk gone" }),
    });
  });
});

describe("forwarding requests", () => {
  it("CancelRead and SetUserIdentity reach the store", async () => {
    await init();
    const identity = { userId: "u", organizationId: "o" };
    send({ kind: DbHostRequestKind.CancelRead, token: "tok" });
    send({ kind: DbHostRequestKind.SetUserIdentity, identity });
    await settle();
    expect(clientAt(0).cancelRead).toHaveBeenCalledWith("tok");
    expect(clientAt(0).setIdentity).toHaveBeenCalledWith(identity);
  });

  it("CancelRead and SetUserIdentity before Init are dropped without a reply", async () => {
    send({ kind: DbHostRequestKind.CancelRead, token: "tok" });
    send({ kind: DbHostRequestKind.SetUserIdentity, identity: null });
    await settle();
    expect(nonLogReplies()).toEqual([]);
  });
});

describe("store death", () => {
  it("logs the reason and exits 1 on the next turn", async () => {
    await init();
    depsAt(0).onDeath("worker errored");
    expect(replies.at(-1)).toEqual({
      kind: DbHostResponseKind.Log,
      message: "db-host store thread lost: worker errored",
    });
    expect(exitCodes).toEqual([]);
    await settle();
    expect(exitCodes).toEqual([1]);
  });

  it("exits with the store-open-timeout code for an open timeout", async () => {
    await init();
    depsAt(0).onDeath(`${STORE_OPEN_TIMEOUT_SIGNATURE} 60000ms`);
    await settle();
    expect(exitCodes).toEqual([STORE_OPEN_TIMEOUT_EXIT_CODE]);
  });
});

describe("Close", () => {
  it("closes and terminates the store, acks, exits 0, and ignores a later death", async () => {
    await init();
    send({ kind: DbHostRequestKind.Close, id: 20 });
    await settle();
    expect(clientAt(0).close).toHaveBeenCalledTimes(1);
    expect(clientAt(0).terminate).toHaveBeenCalledTimes(1);
    expect(seams.watchdogStop).toHaveBeenCalledTimes(1);
    expect(nonLogReplies().at(-1)).toEqual({
      kind: DbHostResponseKind.Result,
      id: 20,
      ok: true,
    });
    expect(exitCodes).toEqual([0]);
    const before = replies.length;
    depsAt(0).onDeath("exited on purpose");
    await settle();
    expect(replies.length).toBe(before);
    expect(exitCodes).toEqual([0]);
  });

  it("acks and exits 0 even when no store was opened", async () => {
    send({ kind: DbHostRequestKind.Close, id: 21 });
    await settle();
    expect(nonLogReplies()).toEqual([
      { kind: DbHostResponseKind.Result, id: 21, ok: true },
    ]);
    expect(exitCodes).toEqual([0]);
  });
});
