import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { gunzipSync } from "node:zlib";
import { DesktopClaudeCodeTelemetrySyncAckReason } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";

const TOKEN_LIFETIME_MS = 15 * 60_000;
const REFRESH_LIFETIME_MS = 30 * 24 * 60 * 60_000;
/**
 * Longer than any test. Node's 5s default closes an idle keep-alive socket that
 * a client whose event loop was busy can still take from its pool; that request
 * then fails with `read ECONNRESET`, which a sync lane treats as a transport
 * error and defers for minutes (seen in the ISS-13459 parity run).
 */
const KEEP_ALIVE_TIMEOUT_MS = 60 * 60_000;

export const CLOUD_PATHS = {
  refresh: "/desktop/session/refresh",
  identity: "/desktop/identity",
  featureFlags: "/desktop/feature-flags",
  register: "/compute-targets/register",
  sessions: "/desktop/agent-sessions/sync",
  invocations: "/desktop/agent-sessions/invocations/sync",
  components: "/desktop/components/sync",
  claudeTelemetry: "/desktop/claude-code-telemetry/sync",
  transcriptPlan: "/desktop/transcripts/sync-plan",
  transcriptComplete: "/desktop/transcripts/complete",
  transcriptSkip: "/desktop/transcripts/skip",
  transcriptUpload: "/stub-s3/transcript",
} as const;

export type StubAccount = {
  refreshToken: string;
  userId: string;
  organizationId: string;
};

export type CloudRequest = {
  method: string;
  path: string;
  query: URLSearchParams;
  bearer: string | null;
  contentEncoding: string | undefined;
  body: unknown;
};

export const ALL_SERVER_CAPABILITIES = {
  agentSessionSync: true,
  agentSessionSyncCompression: true,
  agentSessionSyncActivityChunking: true,
  agentSessionSyncPrRefChunking: true,
  agentSessionSyncMonitoredActivity: true,
  agentSessionSyncSpanExtent: true,
  agentSessionSyncHumanTurnTimestamps: true,
  agentSessionSyncAgentTurnTimestamps: true,
  agentSessionSyncTokenEventOwner: true,
  agentSessionSyncOperationEvidencePaging: true,
} as const;

export type StubCloud = {
  origin: string;
  requests: CloudRequest[];
  telemetryStored: Set<string>;
  to(path: string): CloudRequest[];
  overrides: Map<
    string,
    (request: CloudRequest) => { status: number; body: unknown } | null
  >;
  accessTokenFor(account: StubAccount): string;
  targetIdFor(account: StubAccount): string;
  stop(): Promise<void>;
};

export async function startStubCloud(
  accounts: readonly StubAccount[]
): Promise<StubCloud> {
  const requests: CloudRequest[] = [];
  const telemetryStored = new Set<string>();
  const sessionBodiesByTarget = new Map<string, string[]>();
  const targets = new Map(
    accounts.map((account) => [account.userId, randomUUID()])
  );
  const overrides: StubCloud["overrides"] = new Map();
  const accessTokenFor = (account: StubAccount) => `access-${account.userId}`;
  const accountForBearer = (bearer: string | null) =>
    accounts.find((account) => accessTokenFor(account) === bearer) ?? null;

  const reply = (request: CloudRequest): { status: number; body: unknown } => {
    const override = overrides.get(request.path)?.(request);
    if (override) {
      return override;
    }
    switch (request.path) {
      case CLOUD_PATHS.refresh:
        return refreshReply(request, accounts, accessTokenFor);
      case CLOUD_PATHS.identity:
        return identityReply(accountForBearer(request.bearer));
      case CLOUD_PATHS.register:
        return registerReply(
          request,
          accountForBearer(request.bearer),
          targets
        );
      case CLOUD_PATHS.sessions:
        rememberSessions(request, sessionBodiesByTarget);
        return { status: 200, body: { success: true, data: { synced: true } } };
      case CLOUD_PATHS.invocations:
        return invocationReply(request);
      case CLOUD_PATHS.components:
        return {
          status: 200,
          body: { success: true, data: { accepted: true } },
        };
      case CLOUD_PATHS.claudeTelemetry:
        return claudeTelemetryReply(
          request,
          sessionBodiesByTarget,
          telemetryStored
        );
      case CLOUD_PATHS.transcriptPlan:
        return transcriptPlanReply(request, origin());
      case CLOUD_PATHS.transcriptComplete:
        return transcriptCompleteReply(request);
      case CLOUD_PATHS.transcriptSkip:
        return { status: 200, body: { success: true, data: { ok: true } } };
      case CLOUD_PATHS.transcriptUpload:
        return { status: 200, body: {} };
      default:
        return { status: 404, body: { success: false } };
    }
  };

  const server = createServer((request, response) => {
    readRequest(request)
      .then((parsed) => {
        requests.push(parsed);
        writeReply(response, reply(parsed));
      })
      .catch(() => {
        response.statusCode = 400;
        response.end();
      });
  });
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = () =>
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    origin: origin(),
    requests,
    telemetryStored,
    to: (path) => requests.filter((request) => request.path === path),
    overrides,
    accessTokenFor,
    targetIdFor: (account) => {
      const id = targets.get(account.userId);
      if (id === undefined) {
        throw new Error(`Unknown stub account ${account.userId}`);
      }
      return id;
    },
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function readRequest(request: IncomingMessage): Promise<CloudRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks);
  const contentEncoding = request.headers["content-encoding"];
  const text = (contentEncoding === "gzip" ? gunzipSync(raw) : raw).toString(
    "utf8"
  );
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const authorization = request.headers.authorization;
  return {
    method: request.method ?? "GET",
    path: url.pathname,
    query: url.searchParams,
    bearer: authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null,
    contentEncoding,
    body: parseJson(text),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeReply(
  response: ServerResponse,
  reply: { status: number; body: unknown }
): void {
  response.statusCode = reply.status;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(reply.body));
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function refreshReply(
  request: CloudRequest,
  accounts: readonly StubAccount[],
  accessTokenFor: (account: StubAccount) => string
) {
  const { refreshToken } = recordOf(request.body);
  const account = accounts.find(
    (candidate) => candidate.refreshToken === refreshToken
  );
  if (account === undefined) {
    return { status: 401, body: { error: "invalid_refresh_token" } };
  }
  return {
    status: 200,
    body: {
      accessToken: accessTokenFor(account),
      accessTokenExpiresAt: new Date(
        Date.now() + TOKEN_LIFETIME_MS
      ).toISOString(),
      refreshToken: account.refreshToken,
      refreshTokenExpiresAt: new Date(
        Date.now() + REFRESH_LIFETIME_MS
      ).toISOString(),
      userId: account.userId,
      organizationId: account.organizationId,
    },
  };
}

function identityReply(account: StubAccount | null) {
  if (account === null) {
    return { status: 401, body: {} };
  }
  return {
    status: 200,
    body: {
      userId: account.userId,
      organizationId: account.organizationId,
      email: `${account.userId}@closedloop.test`,
      firstName: "Stub",
      lastName: "Account",
      organizationName: account.organizationId,
      organizationSlug: account.organizationId,
    },
  };
}

function registerReply(
  request: CloudRequest,
  account: StubAccount | null,
  targets: ReadonlyMap<string, string>
) {
  if (account === null) {
    return { status: 401, body: { success: false } };
  }
  return {
    status: 200,
    body: {
      success: true,
      data: {
        id: targets.get(account.userId),
        machineName: recordOf(request.body).machineName,
        isOnline: true,
        serverCapabilities: ALL_SERVER_CAPABILITIES,
      },
    },
  };
}

function invocationReply(request: CloudRequest) {
  const body = recordOf(request.body);
  const parts = Array.isArray(body.parts) ? body.parts : [];
  const part = recordOf(parts[0]);
  return {
    status: 200,
    body: {
      success: true,
      data: {
        accepted: true,
        protocolVersion: part.protocolVersion ?? body.protocolVersion,
        externalGenerationId: part.externalGenerationId ?? "",
        partIndex: part.partIndex ?? 0,
        partHash: part.partHash ?? "",
        state: "activated",
      },
    },
  };
}

function rememberSessions(
  request: CloudRequest,
  bodiesByTarget: Map<string, string[]>
): void {
  const target = request.query.get("computeTargetId") ?? "";
  const bodies = bodiesByTarget.get(target) ?? [];
  bodies.push(JSON.stringify(request.body));
  bodiesByTarget.set(target, bodies);
}

function claudeTelemetryReply(
  request: CloudRequest,
  bodiesByTarget: ReadonlyMap<string, string[]>,
  stored: Set<string>
) {
  const body = recordOf(request.body);
  const { externalSessionId } = recordOf(body.session);
  const dropCounters = Array.isArray(body.dropCounters)
    ? body.dropCounters
    : [];
  const common = {
    protocolVersion: 1,
    dropCountersRecorded: dropCounters.length,
  };
  if (typeof externalSessionId !== "string") {
    return { status: 200, body: { accepted: true, ...common } };
  }
  const target = request.query.get("computeTargetId") ?? "";
  const known = (bodiesByTarget.get(target) ?? []).some((text) =>
    text.includes(externalSessionId)
  );
  if (!known) {
    return {
      status: 200,
      body: {
        accepted: false,
        externalSessionId,
        reason: DesktopClaudeCodeTelemetrySyncAckReason.SessionNotFound,
        ...common,
      },
    };
  }
  stored.add(`${target}/${externalSessionId}`);
  return {
    status: 200,
    body: { accepted: true, externalSessionId, ...common },
  };
}

function transcriptPlanReply(request: CloudRequest, origin: string) {
  const { planEndOffset } = recordOf(request.body);
  return {
    status: 200,
    body: {
      success: true,
      data: {
        mode: "fullPut",
        url: `${origin}${CLOUD_PATHS.transcriptUpload}`,
        planEndOffset,
        syncedByteOffset: 0,
        storedEtag: null,
      },
    },
  };
}

function transcriptCompleteReply(request: CloudRequest) {
  const { planEndOffset } = recordOf(request.body);
  return {
    status: 200,
    body: {
      success: true,
      data: {
        status: TranscriptUploadStatus.Uploaded,
        syncedByteOffset: planEndOffset,
        storedEtag: "stub-etag",
        sessionDetailId: null,
      },
    },
  };
}
