import {
  CLAIRE_SCHEMA_VERSION,
  ClaireLookupOutcome,
  ClaireMissReason,
  ClairePublishRejectedCode,
} from "@repo/api/src/types/claire";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedHandler, RouteContext } from "@/lib/auth/with-auth";
import { POST as lookupRoute } from "./lookup/route";
import { POST as publishRoute } from "./route";

const mocks = vi.hoisted(() => ({
  userId: "a490b1bf-97bd-42e1-86fa-e084e88b4e9a",
  organizationId: "ec03ac4a-c784-413c-8b7b-0156e666024f",
  publish: vi.fn(),
  lookup: vi.fn(),
}));

vi.mock("../auth", async () => {
  const { createTestAuthContext } = await import(
    "@/__tests__/utils/auth-helpers"
  );
  return {
    withSessionMeshAuth:
      (handler: AuthenticatedHandler<unknown>) =>
      (request: NextRequest, context: RouteContext) => {
        const auth = createTestAuthContext();
        return handler(
          {
            ...auth,
            user: {
              ...auth.user,
              id: mocks.userId,
              organizationId: mocks.organizationId,
            },
          },
          request,
          context.params
        );
      },
  };
});
vi.mock("./service", () => ({
  claireService: { publish: mocks.publish, lookup: mocks.lookup },
}));

const IDENTITY = {
  schemaVersion: CLAIRE_SCHEMA_VERSION,
  analysis: { type: "caller_map", version: 1 },
  workspace: {
    repository: "github.com/claire/app",
    revision: "rev-1",
    dirty: false,
    configurationHash: "cfg-1",
    directories: ["src/auth"],
  },
  sources: [{ path: "src/auth/guard.ts", contentHash: "h-guard" }],
};
const PUBLISH_BODY = {
  ...IDENTITY,
  authorAgentId: "claude:claire-author",
  result: { callers: ["src/routes/a.ts"] },
  evidence: [{ path: "src/auth/guard.ts", startLine: 10 }],
  summary: "caller map for guard",
};

function post(
  route: (request: NextRequest, context: RouteContext) => Promise<Response>,
  path: string,
  body: unknown
): Promise<Response> {
  return route(
    new NextRequest(`https://api.example.test/session-mesh/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({}) }
  );
}

describe("ISS-11142 Claire routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("publishes as the authenticated user and organization", async () => {
    mocks.publish.mockResolvedValue({
      ok: true,
      value: { artifactId: "artifact-1", created: true },
    });

    const response = await post(publishRoute, "claire", PUBLISH_BODY);

    expect(response.status).toBe(200);
    expect(mocks.publish).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      artifact: expect.objectContaining({
        authorAgentId: PUBLISH_BODY.authorAgentId,
        summary: PUBLISH_BODY.summary,
      }),
    });
  });

  it("answers a rejected publish with its rejection code", async () => {
    mocks.publish.mockResolvedValue({
      ok: false,
      error: ClairePublishRejectedCode.UnverifiableWorkspace,
    });

    const response = await post(publishRoute, "claire", PUBLISH_BODY);

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain(
      ClairePublishRejectedCode.UnverifiableWorkspace
    );
  });

  it("rejects a malformed publish without reaching the service", async () => {
    const response = await post(publishRoute, "claire", {
      ...PUBLISH_BODY,
      sources: [],
    });

    expect(response.status).toBe(400);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("refuses an authoring token count no real run reaches", async () => {
    const response = await post(publishRoute, "claire", {
      ...PUBLISH_BODY,
      authoringCost: {
        model: "unpriceable-model",
        modelCalls: 1,
        inputTokens: 5e15,
        outputTokens: 0,
        durationMs: 1000,
      },
    });

    expect(response.status).toBe(400);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("looks up as the authenticated user and organization", async () => {
    const miss = {
      outcome: ClaireLookupOutcome.Miss,
      reason: ClaireMissReason.NotFound,
    };
    mocks.lookup.mockResolvedValue(miss);

    const response = await post(lookupRoute, "claire/lookup", {
      ...IDENTITY,
      agentId: "claude:claire-reader",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: miss });
    expect(mocks.lookup).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      query: expect.objectContaining({ agentId: "claude:claire-reader" }),
    });
  });
});
