import { type IncomingMessage, request, type ServerResponse } from "node:http";
import { waitUntil } from "@vercel/functions";
import { afterEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({
  handler: (_request: IncomingMessage, _response: ServerResponse) =>
    Promise.resolve(),
  closeApp: () => Promise.resolve(),
}));

vi.mock("next", () => ({
  default: () => ({
    prepare: () => Promise.resolve(),
    getRequestHandler: () => route.handler,
    close: () => route.closeApp(),
  }),
}));
vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), flush: vi.fn() },
}));

const READY_LINE = /^> Ready on http:\/\/127\.0\.0\.1:(\d+)$/;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, Symbol.for("@vercel/request-context"));
});

describe("server.ts on SIGTERM", () => {
  it("exits 0 only after the in-flight request and its waitUntil work finish and the Next app is closed", async () => {
    vi.stubEnv("HOST", "127.0.0.1");
    vi.stubEnv("PORT", "0");
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as typeof process.exit);
    const ready = vi.spyOn(console, "log");
    const reached = deferred();
    const reply = deferred();
    const background = deferred();
    const closeApp = vi.fn(() => Promise.resolve());
    route.closeApp = closeApp;
    route.handler = async (_request, response) => {
      reached.resolve();
      await reply.promise;
      waitUntil(background.promise);
      response.end("done");
    };
    const before = new Set(process.listeners("SIGTERM"));

    await import("../../server");
    const added = process
      .listeners("SIGTERM")
      .filter((listener) => !before.has(listener));
    try {
      expect(added).toHaveLength(1);
      const port = await vi.waitFor(() => {
        const line = ready.mock.calls
          .map(([message]) => String(message))
          .find((message) => READY_LINE.test(message));
        expect(line).toBeDefined();
        return Number(READY_LINE.exec(line ?? "")?.[1]);
      });
      const inFlight = get(port);
      await reached.promise;

      process.emit("SIGTERM");
      await expect(get(port)).rejects.toMatchObject({ code: "ECONNREFUSED" });
      expect(exit).not.toHaveBeenCalled();

      reply.resolve();
      await expect(inFlight).resolves.toBe("done");
      expect(exit).not.toHaveBeenCalled();

      background.resolve();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
      expect(closeApp).toHaveBeenCalledOnce();
    } finally {
      reply.resolve();
      background.resolve();
      if (added.length > 0) {
        if (
          added.some((listener) =>
            process.listeners("SIGTERM").includes(listener)
          )
        ) {
          process.emit("SIGTERM");
        }
        await vi.waitFor(() => expect(exit).toHaveBeenCalled());
      }
    }
  });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function get(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path: "/" }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve(body));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}
