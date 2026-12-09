import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reserveTestPort } from "./helpers/reserve-test-port.js";

const socketIoMocks = vi.hoisted(() => ({
  namespace: {
    use: vi.fn(),
    on: vi.fn(),
  },
}));

const TEST_PORT = await reserveTestPort(21_000, 1500);
const TEST_SECRET = "test-internal-secret";
const TEST_API_URL = "http://127.0.0.1:19877";
const ORIGINAL_ENV = { ...process.env };

let baseUrl: string;
let stopRelay: (() => Promise<void>) | null = null;

vi.mock("socket.io", () => {
  return {
    Server: class MockServer {
      engine = { on: vi.fn() };
      of(namespace?: string) {
        if (namespace === "/desktop-gateway") {
          return socketIoMocks.namespace;
        }
        return { use() {}, on() {} };
      }

      close() {
        return Promise.resolve();
      }
    },
  };
});

beforeAll(async () => {
  process.env.INTERNAL_API_SECRET = TEST_SECRET;
  process.env.RELAY_PORT = String(TEST_PORT);
  process.env.CLOSEDLOOP_API_URL = TEST_API_URL;
  process.env.NO_PROXY = "127.0.0.1,localhost";
  process.env.no_proxy = "127.0.0.1,localhost";
  process.env.HTTP_PROXY = "";
  process.env.HTTPS_PROXY = "";
  process.env.http_proxy = "";
  process.env.https_proxy = "";

  const relayModule = await import("../index");
  await relayModule.startRelayServer("127.0.0.1");
  stopRelay = relayModule.stopRelayServer;

  baseUrl = `http://127.0.0.1:${TEST_PORT}`;
}, 30_000);

afterAll(async () => {
  if (stopRelay) {
    await stopRelay();
  }
  process.env = { ...ORIGINAL_ENV };
});

type TestRequestOptions = {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
};

type TestResponse = {
  status: number;
  ok: boolean;
  body: string;
};

function requestJson(
  url: string,
  path: string,
  options: TestRequestOptions = {}
): Promise<TestResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${url}${path}`,
      {
        method: options.method ?? "GET",
        headers: options.headers,
        timeout: 2000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? 0,
            ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
            body,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Request timed out"));
    });
    req.on("error", reject);

    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe("GET /health", () => {
  it("returns ok status", async () => {
    const response = await requestJson(baseUrl, "/health");
    const body = JSON.parse(response.body) as {
      status: string;
      uptime: number;
      connectedWorkers: number;
    };

    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(typeof body.uptime).toBe("number");
    expect(typeof body.connectedWorkers).toBe("number");
  });
});

describe("retired dispatch routes", () => {
  it.each(["/dispatch", "/internal/dispatch"])(
    "answers 404 to an authenticated POST %s",
    async (path) => {
      const response = await requestJson(baseUrl, path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-internal-secret": TEST_SECRET,
        },
        body: JSON.stringify({
          targetId: "target-1",
          operation: { commandId: "cmd-1" },
        }),
      });

      expect(response.status).toBe(404);
    }
  );
});

describe("unknown routes", () => {
  it("returns 404 for unknown paths", async () => {
    const response = await requestJson(baseUrl, "/unknown");
    expect(response.status).toBe(404);
  });
});
