import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchTokenTrend: vi.fn(),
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

vi.mock("../analytics-service", () => ({
  analyticsService: { fetchTokenTrend: mocks.fetchTokenTrend },
}));

import { GET as tokenTrendRoute } from "../[slug]/token-trend/route";
import { encodeTokenTrendCursor } from "../token-trend-cursor";

const SLUG = "skill::deep-work";

const SERVICE_RESULT = {
  slug: SLUG,
  points: [
    {
      sessionId: "sess-feb",
      sessionStartedAt: "2026-02-15T00:00:00.000Z",
      model: "claude-opus-4-5",
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.5,
      runtimeMs: 1000,
    },
  ],
  models: ["claude-opus-4-5"],
};

function makeRequest(query = "") {
  return new NextRequest(
    `http://localhost/agent-components/${encodeURIComponent(SLUG)}/token-trend${query}`,
    { method: "GET" }
  );
}

function routeContext(slug: string = SLUG) {
  return { params: Promise.resolve({ slug }) };
}

function forwardedOptions() {
  return mocks.fetchTokenTrend.mock.calls[0][2];
}

describe("GET /agent-components/[slug]/token-trend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
    mocks.fetchTokenTrend.mockResolvedValue(SERVICE_RESULT);
  });

  it("forwards `since` from the query", async () => {
    const response = await tokenTrendRoute(
      makeRequest("?since=2026-02-01"),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(mocks.fetchTokenTrend).toHaveBeenCalledTimes(1);
    expect(forwardedOptions()).toEqual({
      userId: undefined,
      since: "2026-02-01",
      until: undefined,
    });
  });

  it("forwards `until` from the query", async () => {
    await tokenTrendRoute(makeRequest("?until=2026-02-28"), routeContext());

    expect(mocks.fetchTokenTrend).toHaveBeenCalledTimes(1);
    expect(forwardedOptions()).toEqual({
      userId: undefined,
      since: undefined,
      until: "2026-02-28",
    });
  });

  it("forwards `userId` from the query", async () => {
    await tokenTrendRoute(makeRequest("?userId=user-2"), routeContext());

    expect(mocks.fetchTokenTrend).toHaveBeenCalledTimes(1);
    expect(forwardedOptions()).toEqual({
      userId: "user-2",
      since: undefined,
      until: undefined,
    });
  });

  it("scopes to the caller's org from auth, never a client value", async () => {
    mocks.authCtx.organizationId = "org-2";

    const response = await tokenTrendRoute(makeRequest(), routeContext());

    expect(response.status).toBe(200);
    expect(mocks.fetchTokenTrend).toHaveBeenCalledWith(
      "org-2",
      SLUG,
      expect.anything()
    );
  });

  it("reads the trend for the slug from the path param", async () => {
    await tokenTrendRoute(makeRequest(), routeContext());

    expect(mocks.fetchTokenTrend).toHaveBeenCalledWith(
      "org-1",
      SLUG,
      expect.anything()
    );
  });

  it("answers with the trend the service returned", async () => {
    const response = await tokenTrendRoute(makeRequest(), routeContext());
    const body = await response.json();

    expect(body.data).toEqual(SERVICE_RESULT);
  });

  it("maps a null service result to 404", async () => {
    mocks.fetchTokenTrend.mockResolvedValue(null);

    const response = await tokenTrendRoute(makeRequest(), routeContext());

    expect(response.status).toBe(404);
  });

  it("looks up a slug containing a literal percent escape verbatim", async () => {
    const literalPercentSlug = "skill::a%20b";

    await tokenTrendRoute(makeRequest(), routeContext(literalPercentSlug));

    expect(mocks.fetchTokenTrend).toHaveBeenCalledWith(
      "org-1",
      literalPercentSlug,
      expect.anything()
    );
  });

  it("answers a slug with an undecodable percent instead of throwing", async () => {
    const undecodableSlug = "skill::100%-done";

    const response = await tokenTrendRoute(
      makeRequest(),
      routeContext(undecodableSlug)
    );

    expect(response.status).toBe(200);
    expect(mocks.fetchTokenTrend).toHaveBeenCalledWith(
      "org-1",
      undecodableSlug,
      expect.anything()
    );
  });

  it("forwards a decoded `cursor` from the query", async () => {
    const cursor = {
      sessionStartedAtMs: Date.parse("2026-07-01T00:00:00.000Z"),
      agentSessionId: "01a08753-c74c-7349-8010-5d07ee4f8bd4",
    };

    await tokenTrendRoute(
      makeRequest(`?cursor=${encodeTokenTrendCursor(cursor)}`),
      routeContext()
    );

    expect(mocks.fetchTokenTrend).toHaveBeenCalledTimes(1);
    expect(forwardedOptions()).toEqual({
      userId: undefined,
      since: undefined,
      until: undefined,
      cursor,
    });
  });

  it("rejects a cursor it never minted and never reaches the service", async () => {
    const response = await tokenTrendRoute(
      makeRequest("?cursor=not-a-cursor"),
      routeContext()
    );

    expect(response.status).toBe(400);
    expect(mocks.fetchTokenTrend).not.toHaveBeenCalled();
  });

  it("rejects an unparseable date and never reaches the service", async () => {
    const response = await tokenTrendRoute(
      makeRequest("?since=not-a-date"),
      routeContext()
    );

    expect(response.status).toBe(400);
    expect(mocks.fetchTokenTrend).not.toHaveBeenCalled();
  });
});
