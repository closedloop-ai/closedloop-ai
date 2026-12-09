import {
  createServer,
  type Server as HttpServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { gunzipSync } from "node:zlib";
import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "@repo/api/src/types/agent-session";
import {
  buildReadBackResponse,
  type ContentState,
  ContentViolationKind,
  freshContentState,
  type ReadBackResponse,
  recordBatchViolation,
  recordSessionContent,
} from "./soak-cloud-content";
import { MOCK_ORGANIZATION_ID, MOCK_USER_ID } from "./soak-cloud-fixture";

export const MOCK_ACCESS_TOKEN = "soak-harness-access-token";
export const MOCK_ROTATED_REFRESH_TOKEN = "soak-harness-rotated-refresh-token";
const TOKEN_EXPIRY = "2027-12-31T00:00:00.000Z";
const EXPECTED_SYNC_SCHEMA_VERSION = AGENT_SESSION_SYNC_SCHEMA_VERSION;

export type SessionReceive = {
  externalSessionId: string;
  chunkIndex: number | null;
  chunkTotal: number | null;
  dataRevision: number | null;
  encoding: "gzip" | "identity";
  batchId: string;
  syncMode: string;
  receivedAt: string;
};

export type MockCloudStats = {
  helloCount: number;
  refreshCount: number;
  identityCount: number;
  rawSessionReceives: number;
  syncedSessionIds: string[];
  receivesBySession: Record<string, number>;
  deliveriesBySession: Record<string, number>;
  deliveriesBySessionRevision: Record<string, number>;
  unrevisionedDeliveriesBySession: Record<string, number>;
  staleRevisionDeliveries: string[];
  deliveredReceiveUnits: number;
  incompleteChunkSessions: string[];
  invocationPartReceives: number;
  componentBatchReceives: number;
  transcriptRequests: number;
  unknownPaths: string[];
  gzipBatches: number;
  identityBatches: number;
  unexpectedSchemaVersions: number[];
  batchesMissingSchemaVersion: number;
};

export type MockCloudServer = {
  apiOrigin: string;
  computeTargetId: string;
  readBackPath: string;
  stats: () => MockCloudStats;
  readBack: () => ReadBackResponse;
  resetStats: () => void;
  close: () => Promise<void>;
};

export const READ_BACK_PATH = "/desktop/agent-sessions/soak-readback";
const READ_BACK_TIMEOUT_MS = 60_000;

type ChunkAssembly = {
  total: number;
  seen: Set<number>;
};

type MockState = {
  helloCount: number;
  refreshCount: number;
  identityCount: number;
  rawReceives: SessionReceive[];
  synced: Set<string>;
  deliveries: Map<string, number>;
  deliveriesByRevision: Map<string, number>;
  unrevisionedDeliveries: Map<string, number>;
  highestRevisionBySession: Map<string, number>;
  pendingRevisionBySession: Map<string, number>;
  staleRevisionDeliveries: string[];
  deliveredReceiveUnits: number;
  assemblies: Map<string, ChunkAssembly>;
  invocationPartReceives: number;
  componentBatchReceives: number;
  transcriptRequests: number;
  unknownPaths: string[];
  content: ContentState;
  unexpectedSchemaVersions: Set<number>;
  batchesMissingSchemaVersion: number;
};

function freshState(): MockState {
  return {
    helloCount: 0,
    refreshCount: 0,
    identityCount: 0,
    rawReceives: [],
    synced: new Set(),
    deliveries: new Map(),
    deliveriesByRevision: new Map(),
    unrevisionedDeliveries: new Map(),
    highestRevisionBySession: new Map(),
    pendingRevisionBySession: new Map(),
    staleRevisionDeliveries: [],
    deliveredReceiveUnits: 0,
    assemblies: new Map(),
    invocationPartReceives: 0,
    componentBatchReceives: 0,
    transcriptRequests: 0,
    unknownPaths: [],
    content: freshContentState(),
    unexpectedSchemaVersions: new Set(),
    batchesMissingSchemaVersion: 0,
  };
}

export async function startMockCloudServer(options: {
  computeTargetId: string;
  isSyncOutage?: () => boolean;
}): Promise<MockCloudServer> {
  let state = freshState();

  const httpServer = createServer((request, response) => {
    routeHttp(request, response, state, options).catch(() => undefined);
  });
  await listen(httpServer);

  return {
    apiOrigin: originOf(httpServer),
    computeTargetId: options.computeTargetId,
    readBackPath: READ_BACK_PATH,
    stats: () => snapshotStats(state),
    readBack: () => buildReadBackResponse(state.content),
    resetStats: () => {
      state = freshState();
    },
    close: async () => {
      await closeServer(httpServer);
    },
  };
}

function snapshotStats(state: MockState): MockCloudStats {
  const receivesBySession: Record<string, number> = Object.create(null);
  let gzipBatches = 0;
  let identityBatches = 0;
  const batchesSeen = new Set<string>();
  for (const receive of state.rawReceives) {
    receivesBySession[receive.externalSessionId] =
      (receivesBySession[receive.externalSessionId] ?? 0) + 1;
    if (!batchesSeen.has(receive.batchId)) {
      batchesSeen.add(receive.batchId);
      if (receive.encoding === "gzip") {
        gzipBatches += 1;
      } else {
        identityBatches += 1;
      }
    }
  }
  const incomplete: string[] = [];
  for (const [key, assembly] of state.assemblies) {
    if (assembly.seen.size > 0 && assembly.seen.size < assembly.total) {
      incomplete.push(key);
    }
  }
  const deliveriesBySession: Record<string, number> = Object.create(null);
  for (const [id, count] of state.deliveries) {
    deliveriesBySession[id] = count;
  }
  const deliveriesBySessionRevision: Record<string, number> =
    Object.create(null);
  for (const [key, count] of state.deliveriesByRevision) {
    deliveriesBySessionRevision[key] = count;
  }
  const unrevisionedDeliveriesBySession: Record<string, number> =
    Object.create(null);
  for (const [id, count] of state.unrevisionedDeliveries) {
    unrevisionedDeliveriesBySession[id] = count;
  }
  return {
    helloCount: state.helloCount,
    refreshCount: state.refreshCount,
    identityCount: state.identityCount,
    rawSessionReceives: state.rawReceives.length,
    syncedSessionIds: [...state.synced].sort(),
    receivesBySession,
    deliveriesBySession,
    deliveriesBySessionRevision,
    unrevisionedDeliveriesBySession,
    staleRevisionDeliveries: [...state.staleRevisionDeliveries],
    deliveredReceiveUnits: state.deliveredReceiveUnits,
    incompleteChunkSessions: incomplete.sort(),
    invocationPartReceives: state.invocationPartReceives,
    componentBatchReceives: state.componentBatchReceives,
    transcriptRequests: state.transcriptRequests,
    unknownPaths: [...new Set(state.unknownPaths)].sort(),
    gzipBatches,
    identityBatches,
    unexpectedSchemaVersions: [...state.unexpectedSchemaVersions].sort(
      (a, b) => a - b
    ),
    batchesMissingSchemaVersion: state.batchesMissingSchemaVersion,
  };
}

async function routeHttp(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState,
  options: { computeTargetId: string; isSyncOutage?: () => boolean }
): Promise<void> {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const pathname = url.pathname;

  if (request.method === "POST" && pathname === "/compute-targets/register") {
    await drainBody(request);
    state.helloCount += 1;
    writeJson(response, {
      success: true,
      data: {
        id: options.computeTargetId,
        serverCapabilities: {
          agentSessionSync: true,
          agentSessionSyncCompression: true,
          agentSessionSyncActivityChunking: true,
        },
      },
    });
    return;
  }

  if (request.method === "POST" && pathname === "/desktop/session/refresh") {
    await handleSessionRefresh(request, response, state);
    return;
  }
  if (request.method === "GET" && pathname === "/desktop/identity") {
    handleIdentity(response, state);
    return;
  }
  if (request.method === "GET" && pathname === READ_BACK_PATH) {
    await drainBody(request);
    writeJson(response, buildReadBackResponse(state.content));
    return;
  }
  if (
    request.method === "POST" &&
    pathname === "/desktop/agent-sessions/sync"
  ) {
    await handleAgentSessionSync(request, response, state, options);
    return;
  }
  if (
    request.method === "POST" &&
    pathname === "/desktop/agent-sessions/invocations/sync"
  ) {
    await handleInvocationPartSync(request, response, state);
    return;
  }
  if (request.method === "POST" && pathname === "/desktop/components/sync") {
    await handleComponentSync(request, response, state);
    return;
  }
  if (pathname.includes("/transcript")) {
    await handleTranscript(request, response, state);
    return;
  }
  await handleUnknownPath(request, response, state, pathname);
}

function recordSchemaVersion(state: MockState, declared: unknown): void {
  if (typeof declared === "number") {
    if (declared !== EXPECTED_SYNC_SCHEMA_VERSION) {
      state.unexpectedSchemaVersions.add(declared);
    }
    return;
  }
  state.batchesMissingSchemaVersion += 1;
}

function recordSessionCount(
  state: MockState,
  declared: unknown,
  actual: number
): void {
  if (
    typeof declared !== "number" ||
    !Number.isInteger(declared) ||
    declared < 0
  ) {
    recordBatchViolation(
      state.content,
      ContentViolationKind.SessionCountMismatch,
      `batch declared no usable sessionCount while carrying ${actual} sessions`
    );
    return;
  }
  if (declared !== actual) {
    recordBatchViolation(
      state.content,
      ContentViolationKind.SessionCountMismatch,
      `batch declared sessionCount ${declared} while carrying ${actual} sessions`
    );
  }
}

function recordSyncBatch(
  state: MockState,
  batch: unknown,
  contentEncoding: string | string[] | undefined
): void {
  const parsed = batch as {
    batchId?: string;
    syncMode?: string;
    sessionCount?: unknown;
    schemaVersion?: unknown;
    sessions?: {
      externalSessionId?: string;
      dataRevision?: number | null;
      chunk?: { index: number; total: number } | null;
    }[];
  };
  const batchId = parsed.batchId ?? "unknown-batch";
  const syncMode = parsed.syncMode ?? "unknown";
  const encoding = contentEncoding === "gzip" ? "gzip" : "identity";
  recordSchemaVersion(state, parsed.schemaVersion);
  const sessions = parsed.sessions ?? [];
  recordSessionCount(state, parsed.sessionCount, sessions.length);
  for (const session of sessions) {
    const id = session.externalSessionId ?? "unknown-session";
    recordSessionContent(
      state.content,
      session as Record<string, unknown>,
      session.chunk ?? null
    );
    state.rawReceives.push({
      externalSessionId: id,
      chunkIndex: session.chunk?.index ?? null,
      chunkTotal: session.chunk?.total ?? null,
      dataRevision: session.dataRevision ?? null,
      encoding,
      batchId,
      syncMode,
      receivedAt: new Date().toISOString(),
    });
    recordEnvelopeDelivery(
      state,
      id,
      session.dataRevision ?? null,
      session.chunk ?? null
    );
  }
}

function recordEnvelopeDelivery(
  state: MockState,
  id: string,
  dataRevision: number | null,
  chunk: { index: number; total: number } | null
): void {
  if (!chunk) {
    recordDelivery(state, id, dataRevision, 1);
    return;
  }
  if (chunk.index === 0) {
    stagePendingRevision(state, id, dataRevision);
  }
  const key = `${id}#${dataRevision ?? "null"}#${chunk.total}`;
  let assembly = state.assemblies.get(key);
  if (!assembly) {
    assembly = { total: chunk.total, seen: new Set() };
    state.assemblies.set(key, assembly);
  }
  assembly.seen.add(chunk.index);
  if (assembly.seen.size >= assembly.total) {
    recordDelivery(state, id, dataRevision, assembly.total);
    assembly.seen.clear();
  }
}

function stagePendingRevision(
  state: MockState,
  id: string,
  dataRevision: number | null
): void {
  if (!isRealRevision(dataRevision)) {
    return;
  }
  const bar = highWaterRevision(state, id);
  if (bar === null || dataRevision >= bar) {
    state.pendingRevisionBySession.set(id, dataRevision);
  }
}

function highWaterRevision(state: MockState, id: string): number | null {
  const committed = state.highestRevisionBySession.get(id);
  const staged = state.pendingRevisionBySession.get(id);
  if (committed === undefined) {
    return staged ?? null;
  }
  if (staged === undefined) {
    return committed;
  }
  return Math.max(committed, staged);
}

function originOf(server: HttpServer): string {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("mock server did not bind to a TCP port");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function listen(server: HttpServer): Promise<void> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
}

async function closeServer(server: HttpServer): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

function writeJson(response: ServerResponse, data: unknown): void {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(data));
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function drainBody(request: IncomingMessage): Promise<void> {
  for await (const _chunk of request) {
  }
}

type InvocationPartEcho = {
  protocolVersion?: unknown;
  externalGenerationId?: unknown;
  partIndex?: unknown;
  partHash?: unknown;
};

async function handleSessionRefresh(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState
): Promise<void> {
  state.refreshCount += 1;
  await drainBody(request);
  writeJson(response, {
    accessToken: MOCK_ACCESS_TOKEN,
    accessTokenExpiresAt: TOKEN_EXPIRY,
    refreshToken: MOCK_ROTATED_REFRESH_TOKEN,
    refreshTokenExpiresAt: TOKEN_EXPIRY,
    userId: MOCK_USER_ID,
    organizationId: MOCK_ORGANIZATION_ID,
  });
}

function handleIdentity(response: ServerResponse, state: MockState): void {
  state.identityCount += 1;
  writeJson(response, {
    userId: MOCK_USER_ID,
    organizationId: MOCK_ORGANIZATION_ID,
    email: "soak@example.test",
    firstName: "Soak",
    lastName: "Harness",
    organizationName: "Soak Org",
    organizationSlug: "soak-org",
  });
}

async function handleAgentSessionSync(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState,
  options: { isSyncOutage?: () => boolean }
): Promise<void> {
  if (options.isSyncOutage?.()) {
    await drainBody(request);
    response.statusCode = 503;
    writeJson(response, { success: false, error: "injected outage" });
    return;
  }
  const body = await readBody(request);
  let batch: unknown;
  try {
    const raw =
      request.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body;
    batch = JSON.parse(raw.toString("utf8"));
  } catch {
    response.statusCode = 400;
    writeJson(response, { success: false, error: "unparseable body" });
    return;
  }
  recordSyncBatch(state, batch, request.headers["content-encoding"]);
  writeJson(response, { success: true, data: { synced: true } });
}

async function handleInvocationPartSync(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState
): Promise<void> {
  const body = await readBody(request);
  let part: InvocationPartEcho | null = null;
  let protocolVersion: unknown = null;
  try {
    const parsedBody = JSON.parse(body.toString("utf8")) as {
      protocolVersion?: unknown;
      parts?: unknown[];
    };
    protocolVersion = parsedBody.protocolVersion ?? null;
    part = (parsedBody.parts?.[0] ?? null) as InvocationPartEcho | null;
  } catch {
    part = null;
  }
  if (!part) {
    response.statusCode = 400;
    writeJson(response, { success: false, error: "unparseable part" });
    return;
  }
  state.invocationPartReceives += 1;
  writeJson(response, {
    success: true,
    data: {
      accepted: true,
      protocolVersion: part.protocolVersion ?? protocolVersion,
      externalGenerationId: part.externalGenerationId ?? "",
      partIndex: part.partIndex ?? 0,
      partHash: part.partHash ?? "",
      state: "activated",
    },
  });
}

async function handleComponentSync(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState
): Promise<void> {
  await drainBody(request);
  state.componentBatchReceives += 1;
  writeJson(response, { success: true, data: { accepted: true } });
}

async function handleTranscript(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState
): Promise<void> {
  await drainBody(request);
  state.transcriptRequests += 1;
  writeJson(response, { success: true, data: {} });
}

async function handleUnknownPath(
  request: IncomingMessage,
  response: ServerResponse,
  state: MockState,
  pathname: string
): Promise<void> {
  await drainBody(request);
  state.unknownPaths.push(`${request.method} ${pathname}`);
  response.statusCode = 404;
  writeJson(response, { success: false, error: "not found" });
}

function isRealRevision(declared: number | null): declared is number {
  return declared !== null && Number.isInteger(declared) && declared >= 1;
}

function recordDelivery(
  state: MockState,
  id: string,
  dataRevision: number | null,
  receiveUnits: number
): void {
  state.synced.add(id);
  state.deliveries.set(id, (state.deliveries.get(id) ?? 0) + 1);
  if (!isRealRevision(dataRevision)) {
    state.unrevisionedDeliveries.set(
      id,
      (state.unrevisionedDeliveries.get(id) ?? 0) + 1
    );
    state.deliveredReceiveUnits += receiveUnits;
    return;
  }
  const revisionKey = `${id}#${dataRevision}`;
  state.deliveriesByRevision.set(
    revisionKey,
    (state.deliveriesByRevision.get(revisionKey) ?? 0) + 1
  );
  const bar = highWaterRevision(state, id);
  if (bar !== null && dataRevision < bar) {
    state.staleRevisionDeliveries.push(revisionKey);
    return;
  }
  state.deliveredReceiveUnits += receiveUnits;
  state.pendingRevisionBySession.delete(id);
  const committed = state.highestRevisionBySession.get(id);
  if (committed === undefined || dataRevision > committed) {
    state.highestRevisionBySession.set(id, dataRevision);
  }
}

export async function readBackFromCloud(
  mock: MockCloudServer,
  notes: string[]
): Promise<ReadBackResponse | null> {
  try {
    const response = await fetch(`${mock.apiOrigin}${mock.readBackPath}`, {
      signal: AbortSignal.timeout(READ_BACK_TIMEOUT_MS),
    });
    if (!response.ok) {
      notes.push(`read-back failed: HTTP ${response.status}`);
      return null;
    }
    return (await response.json()) as ReadBackResponse;
  } catch (error) {
    notes.push(`read-back failed: ${String(error).slice(0, 200)}`);
    return null;
  }
}
