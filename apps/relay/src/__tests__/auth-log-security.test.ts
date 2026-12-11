import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type NextFn = (err?: Error) => void;
type SocketMiddlewareFn = (socket: MockSocket, next: NextFn) => void;

type MockSocket = {
  id: string;
  connected: boolean;
  data: Record<string, unknown>;
  handshake: {
    auth: Record<string, string>;
    headers: Record<string, string>;
  };
  conn: { transport: { name: string } };
  on: ReturnType<typeof vi.fn>;
  emit: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

function makeMockSocket(
  id: string,
  apiKey = "sk_live_supersecretkey12345"
): MockSocket {
  return {
    id,
    connected: true,
    data: {},
    handshake: {
      auth: { apiKey },
      headers: {},
    },
    conn: { transport: { name: "websocket" } },
    on: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  };
}

let capturedMiddleware: SocketMiddlewareFn | null = null;

vi.mock("socket.io", () => {
  const mockNamespace = {
    use: vi.fn((fn: SocketMiddlewareFn) => {
      capturedMiddleware = fn;
    }),
    on: vi.fn(),
  };
  return {
    Server: class MockServer {
      engine = { on: vi.fn() };
      of() {
        return mockNamespace;
      }

      close() {
        return Promise.resolve();
      }
    },
  };
});

vi.mock("node:http", async () => {
  const { createMockHttpServerFactory } = await import("./http-server-mock.js");
  return { createServer: vi.fn(createMockHttpServerFactory()) };
});

const { mockLogInfo, mockLogWarn, mockLogError } = vi.hoisted(() => ({
  mockLogInfo: vi.fn(),
  mockLogWarn: vi.fn(),
  mockLogError: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: mockLogInfo,
    warn: mockLogWarn,
    error: mockLogError,
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  ConnectionState: {
    Online: "online",
    Disconnected: "disconnected",
    Degraded: "degraded",
  },
  emitProtocolMetric: vi.fn(),
}));

const TEST_SECRET = "test-internal-secret-logsec";
const RAW_API_KEY = "sk_live_supersecretkey12345";
const API_KEY_PREFIX_PATTERN = /sk_/i;

beforeEach(async () => {
  process.env.INTERNAL_API_SECRET = TEST_SECRET;
  process.env.RELAY_PORT = "20502";
  process.env.CLOSEDLOOP_API_URL = "http://127.0.0.1:19880";
  process.env.HEARTBEAT_DEGRADED_THRESHOLD_MS = "60000";

  vi.resetModules();
  mockLogInfo.mockReset();
  mockLogWarn.mockReset();
  mockLogError.mockReset();
  capturedMiddleware = null;

  await import("../index");
});

afterEach(() => {
  vi.restoreAllMocks();
});

function serializeLogArg(arg: unknown): string {
  if (typeof arg === "string") {
    return arg;
  }
  try {
    return JSON.stringify(arg, expandErrors);
  } catch {
    return String(arg);
  }
}

function collectAllLogOutput(): string[] {
  const allCalls = [
    ...mockLogInfo.mock.calls,
    ...mockLogWarn.mock.calls,
    ...mockLogError.mock.calls,
  ];
  return allCalls.flatMap((callArgs) =>
    (callArgs as unknown[]).map((arg) => serializeLogArg(arg))
  );
}

describe("T-6.3: auth validation log security — no key material or raw body in logs", () => {
  it("does not log API key prefix or raw key value on successful auth", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-1", RAW_API_KEY);

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      url: "http://127.0.0.1:19880/internal/api-keys/verify",
      text: () =>
        Promise.resolve(
          JSON.stringify({
            success: true,
            data: {
              organizationId: "org-logsec",
              userId: "user-logsec",
              scopes: ["write"],
            },
          })
        ),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve, reject) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });

    const allOutput = collectAllLogOutput();

    for (const output of allOutput) {
      expect(output).not.toContain(RAW_API_KEY);
    }

    for (const output of allOutput) {
      expect(API_KEY_PREFIX_PATTERN.test(output)).toBe(false);
    }
  });

  it("logs hasApiKey as a boolean (true) rather than the key value or a key prefix", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-2", RAW_API_KEY);

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      url: "http://127.0.0.1:19880/internal/api-keys/verify",
      text: () =>
        Promise.resolve(
          JSON.stringify({
            success: true,
            data: {
              organizationId: "org-logsec2",
              userId: "user-logsec2",
              scopes: ["write"],
            },
          })
        ),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve, reject) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });

    const hasApiKeyInfoCall = mockLogInfo.mock.calls.find((callArgs) => {
      const serialized = (callArgs as unknown[])
        .map((a) => serializeLogArg(a))
        .join(" ");
      return serialized.includes("hasApiKey");
    });

    expect(hasApiKeyInfoCall).toBeDefined();

    const objArg = (hasApiKeyInfoCall as unknown[])[1];
    expect(typeof objArg).toBe("object");
    expect((objArg as Record<string, unknown>).hasApiKey).toBe(true);
    expect((objArg as Record<string, unknown>).keyPrefix).toBeUndefined();
  });

  it("does not log rawBodyPreview or raw response body content on failed auth", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-3", RAW_API_KEY);
    const sensitiveResponseBody =
      '{"error":"invalid_key","detail":"sk_live_supersecretkey12345 rejected"}';

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      url: "http://127.0.0.1:19880/internal/api-keys/verify",
      text: () => Promise.resolve(sensitiveResponseBody),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, () => {
        resolve();
      });
    });

    const allOutput = collectAllLogOutput();

    for (const output of allOutput) {
      expect(output).not.toContain(sensitiveResponseBody);
    }

    for (const output of allOutput) {
      expect(output).not.toContain("rawBodyPreview");
    }

    for (const output of allOutput) {
      expect(output).not.toContain('"error":"invalid_key"');
    }
  });

  it("logs responseLength (number) instead of raw body content on failed auth", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-4", RAW_API_KEY);
    const errorBody = '{"success":false}';

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      url: "http://127.0.0.1:19880/internal/api-keys/verify",
      text: () => Promise.resolve(errorBody),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, () => {
        resolve();
      });
    });

    const errorCallWithLength = mockLogError.mock.calls.find((callArgs) => {
      const serialized = (callArgs as unknown[])
        .map((a) => serializeLogArg(a))
        .join(" ");
      return serialized.includes("responseLength");
    });

    expect(errorCallWithLength).toBeDefined();

    const objArg = (errorCallWithLength as unknown[])[1];
    expect(typeof objArg).toBe("object");
    expect(typeof (objArg as Record<string, unknown>).responseLength).toBe(
      "number"
    );
    expect((objArg as Record<string, unknown>).responseLength).toBe(
      errorBody.length
    );

    expect((objArg as Record<string, unknown>).rawBody).toBeUndefined();
    expect((objArg as Record<string, unknown>).rawBodyPreview).toBeUndefined();
    expect((objArg as Record<string, unknown>).response).toBeUndefined();
  });

  it("does not log API key material on auth rejection due to missing write scope", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-5", RAW_API_KEY);

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      url: "http://127.0.0.1:19880/internal/api-keys/verify",
      text: () =>
        Promise.resolve(
          JSON.stringify({
            success: true,
            data: {
              organizationId: "org-logsec5",
              userId: "user-logsec5",
              scopes: ["read"],
            },
          })
        ),
      headers: { get: () => "application/json" },
    } as unknown as Response);

    await new Promise<void>((resolve) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, () => {
        resolve();
      });
    });

    const allOutput = collectAllLogOutput();

    for (const output of allOutput) {
      expect(output).not.toContain(RAW_API_KEY);
    }

    for (const output of allOutput) {
      expect(API_KEY_PREFIX_PATTERN.test(output)).toBe(false);
    }
  });

  it("does not log API key material when fetch throws during auth", async () => {
    if (!capturedMiddleware) {
      throw new Error("Middleware not captured — module may not have loaded");
    }

    const socket = makeMockSocket("socket-logsec-6", RAW_API_KEY);

    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error(`verify failed for ${RAW_API_KEY}`));

    await new Promise<void>((resolve) => {
      (capturedMiddleware as SocketMiddlewareFn)(socket, () => {
        resolve();
      });
    });

    const allOutput = collectAllLogOutput();

    expect(allOutput.join("\n")).toContain("verify failed for");

    for (const output of allOutput) {
      expect(output).not.toContain(RAW_API_KEY);
    }

    for (const output of allOutput) {
      expect(API_KEY_PREFIX_PATTERN.test(output)).toBe(false);
    }
  });
});

describe("the leak scanner itself", () => {
  it("sees a secret an Error carries, which the scanner used to be blind to", () => {
    expect(
      serializeLogArg({ error: new Error(`verify failed for ${RAW_API_KEY}`) })
    ).toContain(RAW_API_KEY);
  });
});

function expandErrors(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}
