import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_LIMIT_DEFAULT } from "../analytics-validators";

const mocks = vi.hoisted(() => ({
  getRanking: vi.fn(),
  authCtx: {
    userId: "user-1",
    organizationId: "org-1",
    clerkUserId: "clerk-user-1",
  },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (
      request: NextRequest,
      context: { params: Promise<Record<string, string>> }
    ) =>
      handler(
        {
          user: {
            id: mocks.authCtx.userId,
            organizationId: mocks.authCtx.organizationId,
          },
          clerkUserId: mocks.authCtx.clerkUserId,
          authMethod: "session",
        },
        request,
        context.params
      ),
}));

vi.mock("../ranking/service", () => ({
  rankingService: { getRanking: mocks.getRanking },
}));

import { GET as rankingRoute } from "../ranking/route";

const SERVICE_RESULT = {
  items: [
    {
      slug: `${AgentComponentKind.Command}::bravo`,
      name: "bravo",
      kind: AgentComponentKind.Command,
      rank: 1,
      invocations: 9,
      sessions: 1,
      adoptionBreadth: 1,
      errorRate: null,
    },
  ],
  total: 1,
};

function makeRequest(query = "") {
  return new NextRequest(`http://localhost/agent-components/ranking${query}`, {
    method: "GET",
  });
}

const emptyContext = { params: Promise.resolve({}) };

describe("GET /agent-components/ranking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
    mocks.getRanking.mockResolvedValue(SERVICE_RESULT);
  });

  it("reads the leaderboard for the caller's org from auth, never a client value", async () => {
    mocks.authCtx.organizationId = "org-2";

    const response = await rankingRoute(makeRequest(), emptyContext);

    expect(response.status).toBe(200);
    expect(mocks.getRanking).toHaveBeenCalledWith({
      organizationId: "org-2",
      kind: undefined,
      limit: ANALYTICS_LIMIT_DEFAULT,
    });
  });

  it("forwards `kind`", async () => {
    await rankingRoute(
      makeRequest(`?kind=${AgentComponentKind.Command}`),
      emptyContext
    );

    expect(mocks.getRanking).toHaveBeenCalledWith({
      organizationId: "org-1",
      kind: AgentComponentKind.Command,
      limit: ANALYTICS_LIMIT_DEFAULT,
    });
  });

  it("forwards `limit` as the requested page size", async () => {
    await rankingRoute(makeRequest("?limit=2"), emptyContext);

    expect(mocks.getRanking).toHaveBeenCalledWith({
      organizationId: "org-1",
      kind: undefined,
      limit: 2,
    });
  });

  it("rejects a non-positive `limit` and never reaches the service", async () => {
    const response = await rankingRoute(makeRequest("?limit=0"), emptyContext);

    expect(response.status).toBe(400);
    expect(mocks.getRanking).not.toHaveBeenCalled();
  });

  it("answers with the leaderboard the service returned", async () => {
    const response = await rankingRoute(makeRequest(), emptyContext);
    const body = await response.json();

    expect(body.data).toEqual(SERVICE_RESULT);
  });
});
