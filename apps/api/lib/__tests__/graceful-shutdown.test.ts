import { once } from "node:events";
import {
  createServer,
  IncomingMessage,
  request,
  type Server,
  ServerResponse,
} from "node:http";
import { connect, Socket } from "node:net";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_SHUTDOWN_DRAINED_EVENT,
  API_SHUTDOWN_UNFINISHED_WORK_EVENT,
  exitAfterDrainOnSigterm,
  installWaitUntilTracking,
  SHUTDOWN_DRAIN_DEADLINE_MS,
  shutdownApiServer,
  trackRequest,
} from "../graceful-shutdown";

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), flush: vi.fn() },
}));

const VERCEL_REQUEST_CONTEXT = Symbol.for("@vercel/request-context");
const servers: Server[] = [];
const sockets: Socket[] = [];

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, VERCEL_REQUEST_CONTEXT);
  for (const socket of sockets.splice(0)) {
    socket.destroy();
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

describe("shutdownApiServer", () => {
  it("waits for work handed to waitUntil off Vercel", async () => {
    installWaitUntilTracking();
    const work = deferred();
    let finished = false;
    waitUntil(work.promise.then(() => (finished = true)));

    let shutdownDone = false;
    const shutdown = shutdownApiServer(started(createServer())).then(() => {
      shutdownDone = true;
    });
    await flushMicrotasks();
    expect(shutdownDone).toBe(false);

    work.resolve();
    await shutdown;
    expect(finished).toBe(true);
    expect(log.info).toHaveBeenCalledWith(
      "API shutdown drained",
      expect.objectContaining({
        event: API_SHUTDOWN_DRAINED_EVENT,
        unfinishedCount: 0,
      })
    );
  });

  it("refuses new connections and lets an in-flight request and its waitUntil work finish", async () => {
    installWaitUntilTracking();
    const reached = deferred();
    const reply = deferred();
    const background = deferred();
    let backgroundDone = false;
    const { server, port } = await listen(async (response) => {
      reached.resolve();
      await reply.promise;
      waitUntil(background.promise.then(() => (backgroundDone = true)));
      response.end("done");
    });
    const inFlight = get(port);
    await reached.promise;

    let shutdownDone = false;
    const shutdown = shutdownApiServer(started(server)).then(() => {
      shutdownDone = true;
    });
    await expect(get(port)).rejects.toMatchObject({ code: "ECONNREFUSED" });
    expect(shutdownDone).toBe(false);

    reply.resolve();
    await expect(inFlight).resolves.toBe("done");
    expect(shutdownDone).toBe(false);

    background.resolve();
    await shutdown;
    expect(backgroundDone).toBe(true);
  });

  it("waits for a request whose connection was accepted before close but whose headers arrive after it", async () => {
    installWaitUntilTracking();
    let drainLoggedBeforeHandler: boolean | undefined;
    const { server, port } = await listen((response) => {
      drainLoggedBeforeHandler = vi
        .mocked(log.info)
        .mock.calls.some(([message]) => message === "API shutdown drained");
      response.end("late");
      return Promise.resolve();
    });
    const accepted = once(server, "connection");
    const client = connect(port, "127.0.0.1");
    sockets.push(client);
    let received = "";
    client.on("data", (chunk) => {
      received += chunk;
    });
    const [serverSide] = await accepted;
    client.write("GET /late HTTP/1.1\r\nHost: 127.0.0.1\r\n");
    await vi.waitFor(() => expect(serverSide.bytesRead).toBeGreaterThan(0));

    let handlerRanBeforeShutdownResolved: boolean | undefined;
    const shutdown = shutdownApiServer(started(server)).then(() => {
      handlerRanBeforeShutdownResolved = drainLoggedBeforeHandler !== undefined;
    });
    client.write("\r\n");
    await shutdown;

    expect(handlerRanBeforeShutdownResolved).toBe(true);
    expect(drainLoggedBeforeHandler).toBe(false);
    await vi.waitFor(() => expect(received).toContain("late"));
    expect(log.info).toHaveBeenCalledWith(
      "API shutdown drained",
      expect.objectContaining({ unfinishedCount: 0 })
    );
  });

  it("closes the Next app once the server has closed, and logs its after() work still running at the deadline", async () => {
    vi.useFakeTimers();
    const server = createServer();
    servers.push(server);
    let serverClosed = false;
    server.on("close", () => {
      serverClosed = true;
    });
    let closedServerFirst: boolean | undefined;
    const afterWork = deferred();
    const close = vi.fn(() => {
      closedServerFirst = serverClosed;
      return afterWork.promise;
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const shutdown = shutdownApiServer(started(server, close));
      await vi.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_DEADLINE_MS);
      await shutdown;

      expect(closedServerFirst).toBe(true);
      expect(log.error).toHaveBeenCalledWith(
        "API shutdown left work unfinished",
        expect.objectContaining({ label: "Next app.close (after() work)" })
      );
      expect(log.info).toHaveBeenCalledWith(
        "API shutdown drained",
        expect.objectContaining({ unfinishedCount: 1 })
      );
    } finally {
      afterWork.resolve();
    }
  });

  it("logs work still running at the deadline with the request that started it", async () => {
    vi.useFakeTimers();
    installWaitUntilTracking();
    const stuck = deferred();
    try {
      const incoming = incomingRequest("GET", "/documents/doc-1?view=full");
      trackRequest(incoming, new ServerResponse(incoming), () => {
        waitUntil(stuck.promise);
        return Promise.resolve();
      });

      const shutdown = shutdownApiServer(started(createServer()));
      await vi.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_DEADLINE_MS);
      await shutdown;

      expect(log.error).toHaveBeenCalledWith(
        "API shutdown left work unfinished",
        expect.objectContaining({
          event: API_SHUTDOWN_UNFINISHED_WORK_EVENT,
          label: "waitUntil from GET /documents/doc-1",
          runningMs: SHUTDOWN_DRAIN_DEADLINE_MS,
          drainDeadlineMs: SHUTDOWN_DRAIN_DEADLINE_MS,
        })
      );
      expect(log.info).toHaveBeenCalledWith(
        "API shutdown drained",
        expect.objectContaining({ unfinishedCount: 1 })
      );
    } finally {
      stuck.resolve();
    }
  });
});

describe("installWaitUntilTracking on Vercel", () => {
  it("leaves the runtime's own context in place, so waitUntil still reaches Vercel", async () => {
    const vercelWaitUntil = vi.fn();
    Reflect.set(globalThis, VERCEL_REQUEST_CONTEXT, {
      get: () => ({ waitUntil: vercelWaitUntil }),
    });
    installWaitUntilTracking();
    const never = deferred();

    waitUntil(never.promise);
    await shutdownApiServer(started(createServer()));

    expect(vercelWaitUntil).toHaveBeenCalledWith(never.promise);
    expect(log.error).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      "API shutdown drained",
      expect.objectContaining({ unfinishedCount: 0 })
    );
  });
});

describe("exitAfterDrainOnSigterm", () => {
  it("exits 0 on SIGTERM only once the tracked work has settled", async () => {
    installWaitUntilTracking();
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as typeof process.exit);
    const server = createServer();
    const close = vi.spyOn(server, "close");
    const work = deferred();
    waitUntil(work.promise);
    const before = new Set(process.listeners("SIGTERM"));

    exitAfterDrainOnSigterm(Promise.resolve(started(server)));
    const added = process
      .listeners("SIGTERM")
      .filter((listener) => !before.has(listener));
    try {
      expect(added).toHaveLength(1);
      process.emit("SIGTERM");
      await vi.waitFor(() => expect(close).toHaveBeenCalled());
      expect(exit).not.toHaveBeenCalled();

      work.resolve();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    } finally {
      work.resolve();
      for (const listener of added) {
        process.removeListener("SIGTERM", listener);
      }
      exit.mockRestore();
    }
  });
});

function started(
  server: Server,
  close: () => Promise<void> = () => Promise.resolve()
): { server: Server; app: { close: () => Promise<void> } } {
  return { server, app: { close } };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) {
    await Promise.resolve();
  }
}

function incomingRequest(method: string, url: string): IncomingMessage {
  return Object.assign(new IncomingMessage(new Socket()), { method, url });
}

function listen(
  respond: (response: ServerResponse) => Promise<void>
): Promise<{ server: Server; port: number }> {
  const server = createServer((incoming, response) => {
    trackRequest(incoming, response, () => respond(response));
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({ server, port });
    });
  });
}

function get(port: number, path = "/"): Promise<string> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path }, (response) => {
      let body = "";
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => resolve(body));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}
