import type { ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import type { VerifiedApiKeyContext } from "./api-key-contract.js";
import { parsePositiveIntegerEnv } from "./env-parse.js";
import { logMcpEvent } from "./log-event.js";
import { sendTemporarilyUnavailable } from "./oauth-http.js";

export type ResolvedMcpAuth = {
  plaintextKey: string;
  context: VerifiedApiKeyContext;
  grantedScopes: string[];
};

export type McpSession = {
  auth: ResolvedMcpAuth;
  lastActivityMs: number;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
};

export const MCP_SERVER_CACHE_TTL_MS = parsePositiveIntegerEnv(
  "MCP_SERVER_CACHE_TTL_MS",
  60_000
);
export const MCP_MAX_SESSIONS = parsePositiveIntegerEnv(
  "MCP_MAX_SESSIONS",
  200
);
const MAX_TIMER_DELAY_MS = 2_147_483_647;
export const MCP_SESSION_SWEEP_INTERVAL_MS = parsePositiveIntegerEnv(
  "MCP_SESSION_SWEEP_INTERVAL_MS",
  30_000,
  1,
  MAX_TIMER_DELAY_MS
);

export const MCP_CAPACITY_RETRY_AFTER_SECONDS = 1;

export const McpCapacityRefusalReason = {
  Initialize: "initialize",
  StatelessRebuild: "stateless-rebuild",
} as const;
export type McpCapacityRefusalReason =
  (typeof McpCapacityRefusalReason)[keyof typeof McpCapacityRefusalReason];

export const mcpSessions = new Map<string, McpSession>();

let mcpSessionSweepTimer: ReturnType<typeof setInterval> | undefined;

export function closeMcpSession(sessionId: string, session: McpSession): void {
  mcpSessions.delete(sessionId);
  session.server.close().catch(() => {});
}

export function cleanupExpiredMcpSessions(nowMs: number): void {
  for (const [sessionId, session] of mcpSessions.entries()) {
    if (nowMs - session.lastActivityMs > MCP_SERVER_CACHE_TTL_MS) {
      closeMcpSession(sessionId, session);
    }
  }
}

function findLeastRecentlyUsedMcpSession(): [string, McpSession] | undefined {
  let lruEntry: [string, McpSession] | undefined;
  for (const entry of mcpSessions.entries()) {
    if (!lruEntry || entry[1].lastActivityMs < lruEntry[1].lastActivityMs) {
      lruEntry = entry;
    }
  }
  return lruEntry;
}

let pendingMcpSessions = 0;

function evictWhileOverCapacity(occupiedLimit: number): void {
  while (mcpSessions.size + pendingMcpSessions > occupiedLimit) {
    const lruEntry = findLeastRecentlyUsedMcpSession();
    if (!lruEntry) {
      return;
    }
    closeMcpSession(lruEntry[0], lruEntry[1]);
    logMcpEvent("session-evicted", {
      sessionId: lruEntry[0],
      reason: "capacity",
      retained: mcpSessions.size,
    });
  }
}

export type McpSessionReservation = { released: boolean };

export function reserveMcpSessionCapacity(): McpSessionReservation | undefined {
  pendingMcpSessions += 1;
  evictWhileOverCapacity(MCP_MAX_SESSIONS);
  if (mcpSessions.size + pendingMcpSessions > MCP_MAX_SESSIONS) {
    pendingMcpSessions -= 1;
    return undefined;
  }
  return { released: false };
}

export function refuseMcpSessionForCapacity(
  res: ServerResponse,
  method: string | undefined,
  reason: McpCapacityRefusalReason
): void {
  logMcpEvent("session-capacity-refused", {
    method,
    reason,
    retained: mcpSessions.size,
  });
  sendTemporarilyUnavailable(
    res,
    `MCP session capacity (${MCP_MAX_SESSIONS}) is fully committed. Retry shortly.`,
    MCP_CAPACITY_RETRY_AFTER_SECONDS
  );
}

export function releaseMcpSessionCapacity(
  reservation: McpSessionReservation
): void {
  if (reservation.released) {
    return;
  }
  reservation.released = true;
  pendingMcpSessions -= 1;
}

export function admitMcpSession(
  sessionId: string,
  session: McpSession,
  reservation?: McpSessionReservation
): void {
  if (reservation) {
    releaseMcpSessionCapacity(reservation);
  }
  evictWhileOverCapacity(MCP_MAX_SESSIONS - 1);
  mcpSessions.set(sessionId, session);
}

export function startMcpSessionSweep(): void {
  if (mcpSessionSweepTimer) {
    return;
  }
  mcpSessionSweepTimer = setInterval(() => {
    cleanupExpiredMcpSessions(Date.now());
  }, MCP_SESSION_SWEEP_INTERVAL_MS);
  mcpSessionSweepTimer.unref();
}

export function resetMcpSessionCapacity(): void {
  pendingMcpSessions = 0;
}

export function stopMcpSessionSweep(): void {
  if (!mcpSessionSweepTimer) {
    return;
  }
  clearInterval(mcpSessionSweepTimer);
  mcpSessionSweepTimer = undefined;
}
