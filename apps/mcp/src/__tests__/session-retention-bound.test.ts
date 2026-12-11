import { once } from "node:events";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ApiKeyVerificationStatus } from "../api-key-contract.js";

const { verifyApiKeyMock, checkApiReachableMock, logInfoMock, dbBarrier } =
  vi.hoisted(() => ({
    verifyApiKeyMock: vi.fn(),
    checkApiReachableMock: vi.fn(),
    logInfoMock: vi.fn(),
    dbBarrier: {
      waitFor: 0,
      arrived: 0,
      gate: undefined as Promise<void> | undefined,
      open: undefined as (() => void) | undefined,
    },
  }));

vi.mock("@repo/observability/log", () => ({
  log: {
    debug: vi.fn(),
    info: logInfoMock,
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn(),
  },
}));

vi.mock("../api-client.js", () => ({
  verifyApiKey: verifyApiKeyMock,
  verifyApiKeyDetailed: async (plaintextKey: string) => {
    const context = await verifyApiKeyMock(plaintextKey);
    return context
      ? { status: ApiKeyVerificationStatus.Ok, context }
      : { status: ApiKeyVerificationStatus.Invalid };
  },
  checkApiReachable: checkApiReachableMock,
  createApiClient: vi.fn(() => ({})),
}));

vi.mock("@repo/database", () => {
  const db = {
    organization: {
      findUnique: () => Promise.resolve({ slug: "test-org" }),
    },
  };
  const withDb = Object.assign(
    async <T>(fn: (client: typeof db) => Promise<T> | T): Promise<T> => {
      if (dbBarrier.waitFor > 0) {
        dbBarrier.arrived += 1;
        if (dbBarrier.arrived > dbBarrier.waitFor) {
          dbBarrier.open?.();
        }
        await dbBarrier.gate;
      }
      return fn(db);
    },
    {
      tx: async <T>(fn: (client: typeof db) => Promise<T>): Promise<T> =>
        fn(db),
    }
  );
  return { withDb };
});

const TEST_API_KEY = "sk_live_session_bound_test";

const MAX_SESSIONS = 5;
const SWEEP_INTERVAL_MS = 30_000;
const TTL_MS = 60_000;

type McpSessionReservation = { released: boolean };

type SessionLike = {
  server: { close: () => Promise<void> };
  lastActivityMs: number;
};

let admitMcpSession: (
  sessionId: string,
  session: SessionLike,
  reservation?: McpSessionReservation
) => void;
let cleanupExpiredMcpSessions: (nowMs: number) => void;
let startMcpSessionSweep: () => void;
let stopMcpSessionSweep: () => void;
let reserveMcpSessionCapacity: () => McpSessionReservation | undefined;
let releaseMcpSessionCapacity: (r: McpSessionReservation) => void;
let mcpSessions: Map<string, SessionLike>;
let resetInMemorySecurityState: () => void;
let startHttpServer: (port?: number) => import("node:http").Server;

let closedSessionIds: string[] = [];

function claimSlot(): McpSessionReservation {
  const reservation = reserveMcpSessionCapacity();
  if (!reservation) {
    throw new Error("expected a session slot to be available");
  }
  return reservation;
}

function armDbBarrier(waitFor: number): void {
  dbBarrier.waitFor = waitFor;
  dbBarrier.arrived = 0;
  dbBarrier.gate = new Promise<void>((resolve) => {
    dbBarrier.open = resolve;
  });
}

function disarmDbBarrier(): void {
  dbBarrier.open?.();
  dbBarrier.waitFor = 0;
  dbBarrier.arrived = 0;
  dbBarrier.gate = undefined;
  dbBarrier.open = undefined;
}

function refusalReasons(): string[] {
  return logInfoMock.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.startsWith("[mcp] session-capacity-refused "))
    .map((line) => line.split(" ").find((part) => part.startsWith("reason=")))
    .map((part) => part ?? "reason=<absent>");
}

function makeSession(sessionId: string, lastActivityMs: number): SessionLike {
  return {
    server: {
      close: () => {
        closedSessionIds.push(sessionId);
        return Promise.resolve();
      },
    },
    lastActivityMs,
  };
}

const TEST_ENV: Record<string, string> = {
  INTERNAL_API_SECRET: "test-internal-secret",
  MCP_MAX_SESSIONS: String(MAX_SESSIONS),
  MCP_SESSION_SWEEP_INTERVAL_MS: String(SWEEP_INTERVAL_MS),
  MCP_SERVER_CACHE_TTL_MS: String(TTL_MS),
};
const previousEnv = new Map<string, string | undefined>();

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ENV)) {
    previousEnv.set(key, process.env[key]);
    process.env[key] = value;
  }

  const mod = await import("../index.js");
  const testables = mod.__testables as unknown as {
    admitMcpSession: typeof admitMcpSession;
    cleanupExpiredMcpSessions: typeof cleanupExpiredMcpSessions;
    startMcpSessionSweep: typeof startMcpSessionSweep;
    stopMcpSessionSweep: typeof stopMcpSessionSweep;
    reserveMcpSessionCapacity: typeof reserveMcpSessionCapacity;
    releaseMcpSessionCapacity: typeof releaseMcpSessionCapacity;
    mcpSessions: typeof mcpSessions;
    MCP_MAX_SESSIONS: number;
    resetInMemorySecurityState: typeof resetInMemorySecurityState;
  };
  startHttpServer = mod.startHttpServer;

  admitMcpSession = testables.admitMcpSession;
  cleanupExpiredMcpSessions = testables.cleanupExpiredMcpSessions;
  startMcpSessionSweep = testables.startMcpSessionSweep;
  stopMcpSessionSweep = testables.stopMcpSessionSweep;
  reserveMcpSessionCapacity = testables.reserveMcpSessionCapacity;
  releaseMcpSessionCapacity = testables.releaseMcpSessionCapacity;
  mcpSessions = testables.mcpSessions;
  resetInMemorySecurityState = testables.resetInMemorySecurityState;

  if (testables.MCP_MAX_SESSIONS !== MAX_SESSIONS) {
    throw new Error(
      `MCP_MAX_SESSIONS override did not apply: expected ${MAX_SESSIONS}, got ${testables.MCP_MAX_SESSIONS}`
    );
  }
});

afterAll(() => {
  for (const [key, value] of previousEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  previousEnv.clear();
});

beforeEach(() => {
  resetInMemorySecurityState();
  closedSessionIds = [];
  checkApiReachableMock.mockReset();
  checkApiReachableMock.mockResolvedValue(true);
  logInfoMock.mockReset();
  verifyApiKeyMock.mockReset();
  verifyApiKeyMock.mockImplementation((apiKey: string) =>
    apiKey === TEST_API_KEY
      ? {
          userId: "user_1",
          organizationId: "org_1",
          scopes: ["read", "write", "delete"],
        }
      : null
  );
});

const INITIALIZE_PARAMS = {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "burst-client", version: "1.0.0" },
};

async function postMcp(
  port: number,
  options: { sessionId?: string; rpcMethod?: string } = {}
): Promise<{ status: number; retryAfter: string | null }> {
  const { sessionId, rpcMethod = "initialize" } = options;
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${TEST_API_KEY}`,
      "mcp-protocol-version": "2025-03-26",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: rpcMethod,
      params: rpcMethod === "initialize" ? INITIALIZE_PARAMS : {},
    }),
  });
  await response.body?.cancel();
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
  };
}

afterEach(() => {
  stopMcpSessionSweep();
  disarmDbBarrier();
  vi.useRealTimers();
});

describe("MCP session retention is bounded in count", () => {
  it("never retains more than the cap, however fast sessions arrive", () => {
    const burst = MAX_SESSIONS + 20;

    for (let index = 0; index < burst; index += 1) {
      admitMcpSession(
        `session-${index}`,
        makeSession(`session-${index}`, index)
      );
      expect(mcpSessions.size).toBeLessThanOrEqual(MAX_SESSIONS);
    }

    expect(mcpSessions.size).toBe(MAX_SESSIONS);
    expect(closedSessionIds).toHaveLength(burst - MAX_SESSIONS);
  });

  it("evicts the least recently used session, not the oldest admitted", () => {
    admitMcpSession("busy", makeSession("busy", 1000));
    admitMcpSession("target", makeSession("target", 1500));
    for (let index = 0; index < MAX_SESSIONS - 2; index += 1) {
      admitMcpSession(`filler-${index}`, makeSession(`filler-${index}`, 3000));
    }
    expect(mcpSessions.size).toBe(MAX_SESSIONS);

    const busy = mcpSessions.get("busy");
    if (!busy) {
      throw new Error("expected the busy session to still be retained");
    }
    busy.lastActivityMs = 9000;

    admitMcpSession("newcomer", makeSession("newcomer", 10_000));

    expect(mcpSessions.has("target")).toBe(false);
    expect(mcpSessions.has("busy")).toBe(true);
    expect(mcpSessions.has("newcomer")).toBe(true);
    expect(closedSessionIds).toEqual(["target"]);
  });

  it("keeps the newly admitted session rather than evicting it immediately", () => {
    for (let index = 0; index < MAX_SESSIONS; index += 1) {
      admitMcpSession(`filler-${index}`, makeSession(`filler-${index}`, 1000));
    }

    admitMcpSession("newcomer", makeSession("newcomer", 500));

    expect(mcpSessions.has("newcomer")).toBe(true);
    expect(mcpSessions.size).toBe(MAX_SESSIONS);
  });
});

describe("MCP session sweep runs without request traffic", () => {
  it("reaps expired sessions on its own interval", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-27T12:00:00Z"));

    startMcpSessionSweep();
    mcpSessions.set("idle", makeSession("idle", Date.now() - (TTL_MS + 1000)));

    vi.advanceTimersByTime(SWEEP_INTERVAL_MS + 1000);

    expect(mcpSessions.has("idle")).toBe(false);
    expect(closedSessionIds).toEqual(["idle"]);
  });

  it("leaves unexpired sessions alone when the interval fires", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-27T12:00:00Z"));

    startMcpSessionSweep();
    mcpSessions.set("fresh", makeSession("fresh", Date.now()));

    vi.advanceTimersByTime(SWEEP_INTERVAL_MS + 1000);

    expect(mcpSessions.has("fresh")).toBe(true);
    expect(closedSessionIds).toEqual([]);
  });

  it("stops sweeping once the timer is cleared", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-27T12:00:00Z"));

    startMcpSessionSweep();
    stopMcpSessionSweep();
    mcpSessions.set("idle", makeSession("idle", Date.now() - (TTL_MS + 1000)));

    vi.advanceTimersByTime(SWEEP_INTERVAL_MS * 4);

    expect(mcpSessions.has("idle")).toBe(true);
  });

  it("does not stack a second interval when started twice", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-27T12:00:00Z"));

    startMcpSessionSweep();
    startMcpSessionSweep();
    stopMcpSessionSweep();
    mcpSessions.set("idle", makeSession("idle", Date.now() - (TTL_MS + 1000)));

    vi.advanceTimersByTime(SWEEP_INTERVAL_MS * 4);

    expect(mcpSessions.has("idle")).toBe(true);
  });
});

describe("the /mcp initialize path enforces the bound", () => {
  it("holds the cap across a real reconnect burst", async () => {
    const httpServer = startHttpServer(0);
    try {
      await once(httpServer, "listening");
      const address = httpServer.address();
      if (!address || typeof address === "string") {
        throw new Error("expected an ephemeral TCP port");
      }

      const burst = MAX_SESSIONS + 8;
      for (let index = 0; index < burst; index += 1) {
        const { status } = await postMcp(address.port);
        expect({ index, status }).toEqual({ index, status: 200 });
      }

      expect(mcpSessions.size).toBe(MAX_SESSIONS);
    } finally {
      httpServer.close();
    }
  });

  it("refuses the surplus of a concurrent burst rather than building a server for each", async () => {
    const httpServer = startHttpServer(0);
    try {
      await once(httpServer, "listening");
      const address = httpServer.address();
      if (!address || typeof address === "string") {
        throw new Error("expected an ephemeral TCP port");
      }

      armDbBarrier(MAX_SESSIONS);
      const held = Array.from({ length: MAX_SESSIONS }, () =>
        postMcp(address.port)
      );
      await vi.waitFor(
        () => {
          expect(dbBarrier.arrived).toBe(MAX_SESSIONS);
        },
        { timeout: 10_000 }
      );

      const surplus = 8;
      const surplusResponses = await Promise.all(
        Array.from({ length: surplus }, () => postMcp(address.port))
      );

      expect(surplusResponses).toEqual(
        Array.from({ length: surplus }, () => ({
          status: 503,
          retryAfter: "1",
        }))
      );
      expect(refusalReasons()).toEqual(
        Array.from({ length: surplus }, () => "reason=initialize")
      );
      expect(closedSessionIds).toEqual([]);
      expect(mcpSessions.size).toBe(0);

      disarmDbBarrier();
      expect((await Promise.all(held)).map((held) => held.status)).toEqual(
        Array.from({ length: MAX_SESSIONS }, () => 200)
      );
      expect(mcpSessions.size).toBe(MAX_SESSIONS);
    } finally {
      disarmDbBarrier();
      httpServer.close();
    }
  }, 20_000);
});

describe("the /mcp stateless fallback is bound by the same capacity", () => {
  async function withRunningServer(
    run: (port: number) => Promise<void>
  ): Promise<void> {
    const httpServer = startHttpServer(0);
    try {
      await once(httpServer, "listening");
      const address = httpServer.address();
      if (!address || typeof address === "string") {
        throw new Error("expected an ephemeral TCP port");
      }
      await run(address.port);
    } finally {
      disarmDbBarrier();
      httpServer.close();
    }
  }

  it("claims a slot for the rebuild, evicting to make room for it", async () => {
    await withRunningServer(async (port) => {
      const admittedAtMs = Date.now();
      for (let index = 0; index < MAX_SESSIONS; index += 1) {
        admitMcpSession(
          `held-${index}`,
          makeSession(`held-${index}`, admittedAtMs + index)
        );
      }
      expect(mcpSessions.size).toBe(MAX_SESSIONS);

      const { status } = await postMcp(port, {
        sessionId: "session-this-task-lacks",
      });

      expect(status).toBe(200);
      expect(closedSessionIds).toEqual(["held-0"]);
      expect(mcpSessions.size).toBe(MAX_SESSIONS - 1);
    });
  }, 20_000);

  it("refuses the rebuild when every slot is committed to a server being built", async () => {
    await withRunningServer(async (port) => {
      armDbBarrier(MAX_SESSIONS);
      const held = Array.from({ length: MAX_SESSIONS }, () => postMcp(port));
      await vi.waitFor(
        () => {
          expect(dbBarrier.arrived).toBe(MAX_SESSIONS);
        },
        { timeout: 10_000 }
      );

      const { status, retryAfter } = await postMcp(port, {
        sessionId: "session-this-task-lacks",
        rpcMethod: "tools/list",
      });

      expect({ status, retryAfter }).toEqual({ status: 503, retryAfter: "1" });
      expect(refusalReasons()).toEqual(["reason=stateless-rebuild"]);
      expect(dbBarrier.arrived).toBe(MAX_SESSIONS);
      expect(closedSessionIds).toEqual([]);

      disarmDbBarrier();
      expect((await Promise.all(held)).map((held) => held.status)).toEqual(
        Array.from({ length: MAX_SESSIONS }, () => 200)
      );
    });
  }, 20_000);

  it("gives the slot back, so repeated rebuilds do not exhaust the bound", async () => {
    await withRunningServer(async (port) => {
      const statuses: number[] = [];
      for (let index = 0; index <= MAX_SESSIONS; index += 1) {
        const { status } = await postMcp(port, {
          sessionId: `session-this-task-lacks-${index}`,
        });
        statuses.push(status);
      }

      expect(statuses).toEqual(
        Array.from({ length: MAX_SESSIONS + 1 }, () => 200)
      );
      expect(mcpSessions.size).toBe(0);
    });
  }, 30_000);
});

describe("the server lifecycle owns the retention sweep", () => {
  it("reaps an idle session on the interval without any request traffic", () => {
    vi.useFakeTimers();
    const httpServer = startHttpServer(0);
    try {
      const nowMs = Date.now();
      mcpSessions.set("idle", makeSession("idle", nowMs - TTL_MS - 1));

      vi.advanceTimersByTime(SWEEP_INTERVAL_MS);

      expect(mcpSessions.has("idle")).toBe(false);
      expect(closedSessionIds).toEqual(["idle"]);
    } finally {
      httpServer.close();
    }
  });
});

describe("session capacity is reserved before the server is built", () => {
  function fillToCapacity(): void {
    for (let index = 0; index < MAX_SESSIONS; index += 1) {
      admitMcpSession(
        `session-${index}`,
        makeSession(`session-${index}`, 1000 + index)
      );
    }
  }

  it("frees a slot when the claim is taken, not when the session is admitted", () => {
    fillToCapacity();
    expect(mcpSessions.size).toBe(MAX_SESSIONS);

    const reservation = claimSlot();

    expect(mcpSessions.size).toBe(MAX_SESSIONS - 1);
    expect(closedSessionIds).toEqual(["session-0"]);

    releaseMcpSessionCapacity(reservation);
  });

  it("refuses a claim once every slot is held by a server being built", () => {
    fillToCapacity();

    const claims = Array.from({ length: MAX_SESSIONS }, () => claimSlot());
    expect(mcpSessions.size).toBe(0);
    expect(closedSessionIds).toHaveLength(MAX_SESSIONS);

    expect(reserveMcpSessionCapacity()).toBeUndefined();
    expect(closedSessionIds).toHaveLength(MAX_SESSIONS);

    releaseMcpSessionCapacity(claims[0]);
    const reclaimed = reserveMcpSessionCapacity();
    expect(reclaimed).toBeDefined();

    for (const claim of claims.slice(1)) {
      releaseMcpSessionCapacity(claim);
    }
    if (reclaimed) {
      releaseMcpSessionCapacity(reclaimed);
    }
  });

  it("counts every server that is built but not yet admitted", () => {
    fillToCapacity();

    const reservations = [claimSlot(), claimSlot(), claimSlot()];

    expect(mcpSessions.size).toBe(MAX_SESSIONS - 3);

    for (const reservation of reservations) {
      releaseMcpSessionCapacity(reservation);
    }
  });

  it("does not double-release a claim that admission already consumed", () => {
    fillToCapacity();
    const reservation = claimSlot();

    admitMcpSession("admitted", makeSession("admitted", 9999), reservation);
    releaseMcpSessionCapacity(reservation);

    const afterAdmit = mcpSessions.size;
    const second = claimSlot();
    expect(mcpSessions.size).toBe(afterAdmit - 1);
    releaseMcpSessionCapacity(second);
  });
});

describe("cleanupExpiredMcpSessions", () => {
  it("closes the server of every session it drops", () => {
    const nowMs = 1_000_000;
    mcpSessions.set("expired", makeSession("expired", nowMs - TTL_MS - 1));
    mcpSessions.set("live", makeSession("live", nowMs));

    cleanupExpiredMcpSessions(nowMs);

    expect(mcpSessions.has("expired")).toBe(false);
    expect(mcpSessions.has("live")).toBe(true);
    expect(closedSessionIds).toEqual(["expired"]);
  });
});
