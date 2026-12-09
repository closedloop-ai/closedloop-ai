import { SpanErrorSource } from "@closedloop-ai/telemetry-contract/span";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  DesktopAgentSessionsAckReason,
  DesktopAgentSessionsSyncErrorCode,
} from "@repo/api/src/types/agent-session";
import { Result, Status } from "@repo/api/src/types/result";
import type { RequestCompletedSpanAttribution } from "@repo/observability/telemetry/request-completed";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import {
  getRequestSpanAttribution,
  runWithRequestSpanAttribution,
} from "@/lib/observability/request-span-attribution";
import { POST } from "./route";

const COMPUTE_TARGET_ID = "11111111-1111-7111-8111-111111111111";

const SYNC_ERROR_CLASS = "DesktopAgentSessionsSyncError";

describe("POST /desktop/agent-sessions/sync span attribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sync.mockResolvedValue(Result.ok({ synced: true }));
  });

  it("records both a source and a reason-classified type for an ingest rejection", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.IngestionFailed })
    );

    const { response, body, attribution } = await postWithAttribution();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to sync agent session",
      code: DesktopAgentSessionsSyncErrorCode.IngestionFailed,
    });
    expect(attribution?.errorSource).toBe(SpanErrorSource.RouteHandler);
    expect(attribution?.errorType).toBe(
      `${SYNC_ERROR_CLASS}.${DesktopAgentSessionsAckReason.IngestionFailed}`
    );
  });

  it("derives the type suffix from the reason, degrading to the bare class", async () => {
    mocks.sync.mockResolvedValueOnce(Result.err({ reason: Status.Error }));

    const { response, attribution } = await postWithAttribution();

    expect(response.status).toBe(500);
    expect(attribution?.errorSource).toBe(SpanErrorSource.RouteHandler);
    expect(attribution?.errorType).toBe(SYNC_ERROR_CLASS);
  });

  it("classifies a differently-shaped thrown error on the same route", async () => {
    mocks.sync.mockRejectedValueOnce(new TypeError("boom"));

    const { response, body, attribution } = await postWithAttribution();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: "Failed to sync agent session",
      code: DesktopAgentSessionsSyncErrorCode.InternalError,
    });
    expect(attribution?.errorSource).toBe(SpanErrorSource.RouteHandler);
    expect(attribution?.errorType).toBe("TypeError");
  });

  it("attributes nothing when the route returns a client rejection", async () => {
    mocks.sync.mockResolvedValueOnce(
      Result.err({ reason: DesktopAgentSessionsAckReason.ValidationFailed })
    );

    const { response, attribution } = await postWithAttribution();

    expect(response.status).toBe(400);
    expect(attribution?.errorSource).toBeUndefined();
    expect(attribution?.errorType).toBeUndefined();
  });
});

async function postWithAttribution(): Promise<{
  response: Response;
  body: unknown;
  attribution: RequestCompletedSpanAttribution | undefined;
}> {
  let attribution: RequestCompletedSpanAttribution | undefined;
  const response = await runWithRequestSpanAttribution(async () => {
    const result = await POST(request(), routeContext());
    attribution = getRequestSpanAttribution();
    return result;
  });
  return { response, body: await response.json(), attribution };
}

function request(): NextRequest {
  return new NextRequest(
    `https://api.example.test/desktop/agent-sessions/sync?computeTargetId=${COMPUTE_TARGET_ID}`,
    {
      body: JSON.stringify({
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        sessions: [],
      }),
      method: "POST",
    }
  );
}

function routeContext(): { params: Promise<Record<string, string>> } {
  return { params: Promise.resolve({}) };
}
