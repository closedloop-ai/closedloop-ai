import {
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_COMPONENT_LIST_DEFAULT_LIMIT,
  type AgentComponentListQuery,
} from "../validators";

const mocks = vi.hoisted(() => ({
  listForOrg: vi.fn(),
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

vi.mock("../service", () => ({
  agentComponentsService: { listForOrg: mocks.listForOrg },
}));

import { GET as listRoute } from "../route";

const SERVICE_RESULT = {
  items: [
    {
      slug: `${AgentComponentKind.Skill}::alpha`,
      name: "alpha",
      kind: AgentComponentKind.Skill,
    },
  ],
  total: 1,
  hasMore: false,
};

const DEFAULT_PAGE = {
  limit: AGENT_COMPONENT_LIST_DEFAULT_LIMIT,
  offset: 0,
} as const;

function makeRequest(query = "") {
  return new NextRequest(`http://localhost/agent-components${query}`, {
    method: "GET",
  });
}

function routeContext() {
  return { params: Promise.resolve({}) };
}

function forwardedQuery(): AgentComponentListQuery {
  return mocks.listForOrg.mock.calls[0][1];
}

describe("GET /agent-components — filter and sort handoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
    mocks.listForOrg.mockResolvedValue(SERVICE_RESULT);
  });

  it("forwards `kinds` as the selected set, under the caller's org", async () => {
    const response = await listRoute(
      makeRequest(`?kinds=${AgentComponentKind.Command}`),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(mocks.listForOrg).toHaveBeenCalledWith("org-1", {
      kinds: [AgentComponentKind.Command],
      ...DEFAULT_PAGE,
    });
  });

  it("forwards a repeated `kinds` param as the whole selected set", async () => {
    await listRoute(
      makeRequest(
        `?kinds=${AgentComponentKind.Command}&kinds=${AgentComponentKind.Skill}`
      ),
      routeContext()
    );

    expect(mocks.listForOrg).toHaveBeenCalledTimes(1);
    expect(forwardedQuery().kinds).toEqual([
      AgentComponentKind.Command,
      AgentComponentKind.Skill,
    ]);
  });

  it("collapses a repeated `kinds` value instead of forwarding one arm each", async () => {
    const repeated = Array.from(
      { length: 200 },
      () => `kinds=${AgentComponentKind.Command}`
    ).join("&");

    await listRoute(makeRequest(`?${repeated}`), routeContext());

    expect(forwardedQuery().kinds).toEqual([AgentComponentKind.Command]);
  });

  it("forwards `harness`", async () => {
    await listRoute(makeRequest(`?harness=${Harness.Codex}`), routeContext());

    expect(mocks.listForOrg).toHaveBeenCalledWith("org-1", {
      harness: Harness.Codex,
      ...DEFAULT_PAGE,
    });
  });

  it("forwards `sortBy`/`sortDir` as the requested key and direction", async () => {
    await listRoute(
      makeRequest(
        `?sortBy=${AgentComponentSortKey.Invocations}&sortDir=${AgentComponentSortDir.Desc}`
      ),
      routeContext()
    );

    expect(mocks.listForOrg).toHaveBeenCalledWith("org-1", {
      sortBy: AgentComponentSortKey.Invocations,
      sortDir: AgentComponentSortDir.Desc,
      ...DEFAULT_PAGE,
    });
  });

  it("answers with the page the service returned", async () => {
    const response = await listRoute(makeRequest(), routeContext());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toEqual(SERVICE_RESULT);
  });
});
