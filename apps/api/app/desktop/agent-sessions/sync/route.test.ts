import { gzipSync } from "node:zlib";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  DesktopAgentSessionsAckReason,
  DesktopAgentSessionsSyncErrorCode,
  SYNC_CONTENT_ENCODING_HEADER,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID } from "@repo/api/src/types/desktop-sync-ack-detail";
import { Result, Status } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS } from "@/lib/fixed-window-rate-limiter";

const mocks = vi.hoisted(() => ({
  auth: {
    clerkUserId: "clerk-user-1",
    user: {
      id: "user-1",
      organizationId: "org-1",
    },
  },
  sync: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(mocks.auth, request),
}));

vi.mock("./service", () => ({
  desktopAgentSessionsSyncService: {
    sync: mocks.sync,
  },
}));

import { maxDuration, POST } from "./route";

const COMPUTE_TARGET_ID = "11111111-1111-7111-8111-111111111111";

describe("POST /desktop/agent-sessions/sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sync.mockResolvedValue(Result.ok({ synced: true }));
  });

  it("passes valid targeted sync payloads to the service", async () => {
    const payload = {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      sessions: [],
    };

    const response = await POST(request(payload), routeContext());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ success: true, data: { synced: true } });
    expect(mocks.sync).toHaveBeenCalledWith(
      {
        clerkUserId: "clerk-user-1",
        computeTargetId: COMPUTE_TARGET_ID,
        organizationId: "org-1",
        rawBody: payload,
        userId: "user-1",
      },
      undefined
    );
  });

  it("rejects oversized payloads before invoking sync", async () => {
    const response = await POST(
      request({ padding: "x".repeat(263_000) }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(413);
    expect(body).toEqual({
      success: false,
      error: "Request body too large",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("rejects requests without computeTargetId before reading sync data", async () => {
    const response = await POST(
      new NextRequest("https://api.example.test/desktop/agent-sessions/sync", {
        body: JSON.stringify({
          schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
          sessions: [],
        }),
        method: "POST",
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "computeTargetId is required",
      details: { reason: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("rejects a malformed computeTargetId as a 400 before invoking sync", async () => {
    const response = await POST(
      new NextRequest(
        "https://api.example.test/desktop/agent-sessions/sync?computeTargetId=abc",
        {
          body: JSON.stringify({
            schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
            sessions: [],
          }),
          method: "POST",
        }
      ),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "computeTargetId must be a UUID",
      details: { reason: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID },
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON before invoking sync", async () => {
    const response = await POST(
      new NextRequest(
        `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
        {
          body: "{not-json",
          method: "POST",
        }
      ),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Invalid JSON body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("maps target-ownership rejections to a coded forbidden", async () => {
    mocks.sync.mockResolvedValueOnce(Result.err({ reason: Status.Forbidden }));

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toEqual({
      success: false,
      error: "Forbidden",
      code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
    });
  });

  it("maps shared rate-limit rejections to a coded 429 response", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.RateLimited })
    );

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(body).toEqual({
      success: false,
      error: "Rate limited",
      code: DesktopAgentSessionsSyncErrorCode.RateLimited,
    });
    expect(response.headers.get("Retry-After")).toBe(
      String(FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS)
    );
  });

  it("ISS-10014: sends no Retry-After on a rejection a wait cannot fix", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.ValidationFailed })
    );

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Retry-After")).toBeNull();
  });

  it("maps shared validation rejections to a coded 400 response", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.ValidationFailed })
    );

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
    });
  });

  it("returns the server's field/path detail on a coded 400 response", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
        detail: "session_count_mismatch",
      })
    );

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
      details: { reason: "session_count_mismatch" },
    });
  });

  it("maps ingestion failures to a coded 500 response", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.IngestionFailed })
    );

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to sync agent session",
      code: DesktopAgentSessionsSyncErrorCode.IngestionFailed,
    });
  });

  it("maps unexpected exceptions to a coded 500 response", async () => {
    mocks.sync.mockRejectedValueOnce(new Error("boom"));

    const response = await POST(
      request({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to sync agent session",
      code: DesktopAgentSessionsSyncErrorCode.InternalError,
    });
  });

  it("declares an explicit function duration ceiling above the client timeout", () => {
    expect(maxDuration).toBe(60);
  });

  it("decompresses a gzip body and passes the decoded payload to sync", async () => {
    const payload = {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "550e8400-e29b-41d4-a716-446655440000",
      syncMode: "incremental",
      sessionCount: 0,
      sessions: [],
      encoding: SyncPayloadEncoding.Gzip,
    };

    const response = await POST(gzipRequest(payload), routeContext());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ success: true, data: { synced: true } });
    expect(mocks.sync).toHaveBeenCalledWith(
      {
        clerkUserId: "clerk-user-1",
        computeTargetId: COMPUTE_TARGET_ID,
        organizationId: "org-1",
        rawBody: payload,
        userId: "user-1",
      },
      undefined
    );
  });

  it("still ingests a legacy uncompressed body with no encoding header", async () => {
    const payload = {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      sessions: [],
    };

    const response = await POST(request(payload), routeContext());

    expect(response.status).toBe(200);
    const call = mocks.sync.mock.calls[0][0] as { rawBody: unknown };
    expect(call.rawBody).toEqual(payload);
  });

  it("rejects an over-ceiling decompressed gzip body without reaching sync", async () => {
    const bomb = { padding: "a".repeat(24 * 1024 * 1024) };
    const response = await POST(gzipRequest(bomb), routeContext());
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Invalid compressed body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("accepts a gzip body that decompresses past the OLD 4 MiB ceiling", async () => {
    const payload = {
      schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
      batchId: "550e8400-e29b-41d4-a716-446655440001",
      syncMode: "incremental",
      sessionCount: 0,
      sessions: [],
      encoding: SyncPayloadEncoding.Gzip,
      padding: "a".repeat(8 * 1024 * 1024),
    };

    const response = await POST(gzipRequest(payload), routeContext());

    expect(response.status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledWith(
      expect.objectContaining({ rawBody: payload }),
      undefined
    );
  });

  it("rejects a gzip-declared body that is not valid gzip", async () => {
    const response = await POST(
      new NextRequest(
        `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
        {
          body: "not-gzip-bytes",
          method: "POST",
          headers: { [SYNC_CONTENT_ENCODING_HEADER]: SyncPayloadEncoding.Gzip },
        }
      ),
      routeContext()
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Invalid compressed body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it("returns a 500 when the compressed request stream errors mid-read", async () => {
    const response = await POST(erroringGzipRequest(), routeContext());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to read request body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("returns a 500 for an uncompressed body short of its Content-Length", async () => {
    const response = await POST(truncatedRequest(), routeContext());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to read request body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("returns a 500 for a compressed body short of its Content-Length", async () => {
    const response = await POST(truncatedGzipRequest(), routeContext());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to read request body",
    });
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("still returns a 400 for a complete malformed uncompressed body", async () => {
    const response = await POST(malformedRequest(), routeContext());
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({ success: false, error: "Invalid JSON body" });
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});

function shortStream(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function truncatedRequest(): NextRequest {
  const partial = Buffer.from('{"protocolVersion":1,"sessions":[');
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      duplex: "half",
      body: shortStream(new Uint8Array(partial)),
      method: "POST",
      headers: { "Content-Length": String(partial.byteLength + 8) },
    } as ConstructorParameters<typeof NextRequest>[1]
  );
}

function truncatedGzipRequest(): NextRequest {
  const whole = gzipSync(
    Buffer.from(JSON.stringify({ protocolVersion: 1, sessions: [] }))
  );
  const partial = whole.subarray(0, whole.byteLength - 4);
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      duplex: "half",
      body: shortStream(new Uint8Array(partial)),
      method: "POST",
      headers: {
        [SYNC_CONTENT_ENCODING_HEADER]: SyncPayloadEncoding.Gzip,
        "Content-Length": String(whole.byteLength),
      },
    } as ConstructorParameters<typeof NextRequest>[1]
  );
}

function malformedRequest(): NextRequest {
  const bytes = Buffer.from("not valid json");
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      duplex: "half",
      body: shortStream(new Uint8Array(bytes)),
      method: "POST",
      headers: { "Content-Length": String(bytes.byteLength) },
    } as ConstructorParameters<typeof NextRequest>[1]
  );
}

function request(body: unknown): NextRequest {
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      body: JSON.stringify(body),
      method: "POST",
    }
  );
}

function gzipRequest(body: unknown): NextRequest {
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      body: gzipSync(Buffer.from(JSON.stringify(body))),
      method: "POST",
      headers: { [SYNC_CONTENT_ENCODING_HEADER]: SyncPayloadEncoding.Gzip },
    }
  );
}

function erroringGzipRequest(): NextRequest {
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("stream aborted"));
    },
  });
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      duplex: "half",
      body,
      method: "POST",
      headers: { [SYNC_CONTENT_ENCODING_HEADER]: SyncPayloadEncoding.Gzip },
    }
  );
}

function routeContext(): { params: Promise<Record<string, string>> } {
  return { params: Promise.resolve({}) };
}
