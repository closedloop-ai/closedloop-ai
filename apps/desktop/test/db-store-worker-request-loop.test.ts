import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeDbHostResult } from "../src/main/database/db-host/db-host-result-codec.js";
import {
  type DbStoreRequest,
  DbStoreRequestKind,
  type DbStoreResponse,
  DbStoreResponseKind,
} from "../src/main/database/db-host/db-store-protocol.js";

const seams = vi.hoisted(() => ({
  port: null as null | {
    on: (event: string, listener: (message: unknown) => void) => void;
    postMessage: (message: unknown) => void;
  },
  posts: [] as unknown[],
  host: {
    open: null as unknown,
    execute: null as unknown,
    close: null as unknown,
    setIdentity: null as unknown,
    publishMemorySample: null as unknown,
  },
  hostLoadError: null as unknown,
  cancelled: [] as string[],
  underCancellation: [] as string[],
}));

vi.mock("node:worker_threads", () => ({
  get parentPort() {
    return seams.port;
  },
}));
vi.mock("../src/main/database/db-host/db-store-host.js", () => ({
  createDbStoreHost: () => {
    if (seams.hostLoadError !== null) {
      throw seams.hostLoadError;
    }
    return seams.host;
  },
}));
vi.mock("../src/main/database/db-host/store-read-cancellation.js", () => ({
  markStoreReadCancelled: (token: string) => {
    seams.cancelled.push(token);
  },
  runStoreReadUnderCancellation: (token: string, run: () => unknown) => {
    seams.underCancellation.push(token);
    return run();
  },
}));

let emitter: EventEmitter;

beforeEach(async () => {
  seams.posts = [];
  seams.cancelled = [];
  seams.underCancellation = [];
  seams.hostLoadError = null;
  seams.host = {
    open: vi.fn(() => Promise.resolve()),
    execute: vi.fn((op: string) => Promise.resolve({ op })),
    close: vi.fn(() => Promise.resolve()),
    setIdentity: vi.fn(),
    publishMemorySample: vi.fn(),
  };
  emitter = new EventEmitter();
  seams.port = {
    on: (event, listener) => {
      emitter.on(event, listener);
    },
    postMessage: (message) => {
      seams.posts.push(message);
    },
  };
  vi.resetModules();
  await import("../src/main/database/db-host/db-store-worker.js");
});

afterEach(() => {
  vi.doUnmock("../src/main/database/db-host/db-host-result-codec.js");
  vi.restoreAllMocks();
});

function send(request: DbStoreRequest | unknown): void {
  emitter.emit("message", request);
}

const WAIT = { timeout: 5000, interval: 5 };

async function waitForPosts(count: number): Promise<void> {
  await vi.waitFor(() => {
    if (seams.posts.length < count) {
      throw new Error(`waiting for ${count} posts, have ${seams.posts.length}`);
    }
  }, WAIT);
}

async function sendCloseAndAwaitAck(): Promise<void> {
  const before = seams.posts.length;
  send({ kind: DbStoreRequestKind.Close });
  await waitForPosts(before + 1);
}

function posted(): DbStoreResponse[] {
  return seams.posts as DbStoreResponse[];
}

async function open(): Promise<void> {
  const before = seams.posts.length;
  send({ kind: DbStoreRequestKind.Open, options: { dataDir: "/data" } });
  await waitForPosts(before + 1);
}

function hostFn(name: keyof typeof seams.host): ReturnType<typeof vi.fn> {
  return seams.host[name] as ReturnType<typeof vi.fn>;
}

describe("message filter", () => {
  it("ignores a message that is not a store request", async () => {
    send({ kind: "other" });
    send("x");
    await sendCloseAndAwaitAck();
    expect(posted()).toEqual([{ kind: DbStoreResponseKind.Closed }]);
  });
});

describe("Open", () => {
  it("opens the host and answers Opened", async () => {
    await open();
    expect(hostFn("open")).toHaveBeenCalledWith({ dataDir: "/data" });
    expect(posted()).toEqual([{ kind: DbStoreResponseKind.Opened }]);
  });

  it("answers Opened with the error and leaves the store closed", async () => {
    hostFn("open").mockRejectedValueOnce(new Error("migration refused"));
    await open();
    await waitForPosts(1);
    expect(posted()).toEqual([
      {
        kind: DbStoreResponseKind.Opened,
        error: expect.objectContaining({ message: "migration refused" }),
      },
    ]);
    send({ kind: DbStoreRequestKind.Execute, id: 1, op: "a", args: [] });
    await waitForPosts(2);
    expect(posted().at(-1)).toEqual({
      kind: DbStoreResponseKind.Result,
      id: 1,
      ok: false,
      error: expect.objectContaining({ message: "db-host not initialized" }),
    });
  });

  it("a host that throws at construction is reported the same way", async () => {
    seams.hostLoadError = new Error("no driver");
    await open();
    await waitForPosts(1);
    expect(posted()).toEqual([
      {
        kind: DbStoreResponseKind.Opened,
        error: expect.objectContaining({ message: "no driver" }),
      },
    ]);
  });
});

describe("Execute", () => {
  it("fails before Open with not-initialized", async () => {
    send({ kind: DbStoreRequestKind.Execute, id: 2, op: "a", args: [] });
    await waitForPosts(1);
    expect(posted()).toEqual([
      {
        kind: DbStoreResponseKind.Result,
        id: 2,
        ok: false,
        error: expect.objectContaining({ message: "db-host not initialized" }),
      },
    ]);
  });

  it("runs the op, publishes memory first, and posts an encoded result", async () => {
    await open();
    send({
      kind: DbStoreRequestKind.Execute,
      id: 3,
      op: "sessions.getAll",
      args: [1],
    });
    await waitForPosts(2);
    expect(hostFn("execute")).toHaveBeenCalledWith("sessions.getAll", [1]);
    expect(hostFn("publishMemorySample")).toHaveBeenCalledTimes(1);
    expect(seams.underCancellation).toEqual([]);
    const result = posted().at(-1);
    if (result?.kind !== DbStoreResponseKind.Result || !result.ok) {
      throw new Error("expected an ok result");
    }
    expect(result.id).toBe(3);
    expect("encoded" in result && result.encoded).toBeInstanceOf(ArrayBuffer);
    if ("encoded" in result && result.encoded) {
      expect(decodeDbHostResult(new Uint8Array(result.encoded))).toEqual({
        op: "sessions.getAll",
      });
    }
  });

  it("runs a tokened op under its cancellation scope", async () => {
    await open();
    send({
      kind: DbStoreRequestKind.Execute,
      id: 4,
      op: "sessions.getAll",
      args: [],
      cancellationToken: "tok",
    });
    await waitForPosts(2);
    expect(seams.underCancellation).toEqual(["tok"]);
  });

  it("answers ok:false when the op throws", async () => {
    await open();
    hostFn("execute").mockRejectedValueOnce(new Error("disk full"));
    send({ kind: DbStoreRequestKind.Execute, id: 5, op: "a", args: [] });
    await waitForPosts(2);
    expect(posted().at(-1)).toEqual({
      kind: DbStoreResponseKind.Result,
      id: 5,
      ok: false,
      error: expect.objectContaining({ message: "disk full" }),
    });
    expect(hostFn("publishMemorySample")).not.toHaveBeenCalled();
  });

  it("posts the plain value and logs once when the result codec cannot load", async () => {
    vi.doMock("../src/main/database/db-host/db-host-result-codec.js", () => {
      throw new Error("codec missing");
    });
    vi.resetModules();
    emitter.removeAllListeners();
    seams.posts = [];
    await import("../src/main/database/db-host/db-store-worker.js");
    await open();
    send({ kind: DbStoreRequestKind.Execute, id: 6, op: "x", args: [] });
    await waitForPosts(3);
    send({ kind: DbStoreRequestKind.Execute, id: 7, op: "y", args: [] });
    await waitForPosts(4);
    const logs = posted().filter((p) => p.kind === DbStoreResponseKind.Log);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      message: expect.stringContaining(
        "db-host result codec failed to load; results cross as plain values:"
      ),
    });
    const results = posted().filter(
      (p) => p.kind === DbStoreResponseKind.Result
    );
    expect(results).toEqual([
      { kind: DbStoreResponseKind.Result, id: 6, ok: true, value: { op: "x" } },
      { kind: DbStoreResponseKind.Result, id: 7, ok: true, value: { op: "y" } },
    ]);
  });
});

describe("SetIdentity, CancelRead, Close", () => {
  it("SetIdentity reaches an open host and is dropped before Open", async () => {
    send({ kind: DbStoreRequestKind.SetIdentity, identity: null });
    await open();
    expect(hostFn("setIdentity")).not.toHaveBeenCalled();
    const identity = { userId: "u", organizationId: "o" };
    send({ kind: DbStoreRequestKind.SetIdentity, identity });
    await vi.waitFor(() => {
      expect(hostFn("setIdentity")).toHaveBeenCalledWith(identity);
    }, WAIT);
    expect(hostFn("setIdentity")).toHaveBeenCalledTimes(1);
  });

  it("CancelRead marks the token", async () => {
    send({ kind: DbStoreRequestKind.CancelRead, token: "t1" });
    await sendCloseAndAwaitAck();
    expect(seams.cancelled).toEqual(["t1"]);
    expect(posted()).toEqual([{ kind: DbStoreResponseKind.Closed }]);
  });

  it("Close closes the host and acks; a failing close still acks", async () => {
    await open();
    hostFn("close").mockRejectedValueOnce(new Error("busy"));
    send({ kind: DbStoreRequestKind.Close });
    await waitForPosts(2);
    expect(hostFn("close")).toHaveBeenCalledTimes(1);
    expect(posted().at(-1)).toEqual({ kind: DbStoreResponseKind.Closed });
    send({ kind: DbStoreRequestKind.Execute, id: 8, op: "a", args: [] });
    await waitForPosts(3);
    expect(posted().at(-1)).toMatchObject({ id: 8, ok: false });
  });

  it("Close before Open still acks", async () => {
    send({ kind: DbStoreRequestKind.Close });
    await waitForPosts(1);
    expect(posted()).toEqual([{ kind: DbStoreResponseKind.Closed }]);
  });
});
