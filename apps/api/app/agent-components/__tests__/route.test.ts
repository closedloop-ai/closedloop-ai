import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const mockListForOrg = vi.fn();
  const mockGetDetailForOrg = vi.fn();
  const mockSync = vi.fn();

  const authCtx = {
    userId: "user-1",
    organizationId: "org-1",
    clerkUserId: "clerk-user-1",
  };

  return { mockListForOrg, mockGetDetailForOrg, mockSync, authCtx };
});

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
  agentComponentsService: {
    listForOrg: mocks.mockListForOrg,
    getDetailForOrg: mocks.mockGetDetailForOrg,
  },
}));

vi.mock("@/app/desktop/components/sync/service", () => ({
  desktopComponentsSyncService: {
    sync: mocks.mockSync,
  },
}));

vi.mock("@/lib/desktop-agent-sessions-schema", () => ({
  desktopAgentComponentsPayloadSchema: {
    safeParse: (data: unknown) => ({ success: true, data }),
  },
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION: 1,
}));

import { POST as syncRoute } from "@/app/desktop/components/sync/route";
import { GET as detailRoute } from "../[slug]/route";
import { GET as listRoute } from "../route";

function makeListRequest(query = "") {
  return new NextRequest(`http://localhost/agent-components${query}`, {
    method: "GET",
  });
}

function makeDetailRequest(slug: string) {
  return new NextRequest(
    `http://localhost/agent-components/${encodeURIComponent(slug)}`,
    { method: "GET" }
  );
}

const SYNC_TARGET_ID = "11111111-1111-7111-8111-111111111111";
const OTHER_ORG_TARGET_ID = "99999999-9999-7999-8999-999999999999";

function makeSyncRequest(computeTargetId: string, body: unknown) {
  return new NextRequest(
    `http://localhost/desktop/components/sync?computeTargetId=${computeTargetId}`,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  );
}

function listRouteContext() {
  return { params: Promise.resolve({}) };
}

function detailRouteContext(slug: string) {
  return { params: Promise.resolve({ slug }) };
}

function buildComponentItem(overrides: Record<string, unknown> = {}) {
  return {
    id: "ac-uuid-1",
    slug: (overrides.slug as string | undefined) ?? "skill::my-skill",
    name: "My Skill",
    kind: "skill",
    sourceType: "repo",
    source: "my-skill",
    harness: "claude",
    invocations: 5,
    sessions: 2,
    locPerDollar: null,
    trend: [],
    owner: "Ada Lovelace",
    collaborators: [],
    computeTargetIds: ["target-1"],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-10T00:00:00.000Z",
    ...overrides,
  };
}

function buildSyncPayload() {
  return {
    schemaVersion: 1,
    batchId: "11111111-1111-4111-8111-111111111111",
    syncMode: "incremental",
    componentCount: 1,
    components: [
      {
        externalId: "skill::my-skill",
        componentKind: "skill",
        harness: "claude",
        name: "My Skill",
        componentKey: "my-skill",
        version: null,
        description: null,
        sourceUrl: null,
        installPath: null,
        packId: null,
        scope: null,
        projectPath: null,
        metadata: null,
        firstSeenAt: "2026-01-01T00:00:00.000Z",
        lastSeenAt: "2026-01-10T00:00:00.000Z",
        uninstalledAt: null,
      },
    ],
  };
}

describe("GET /agent-components", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
    mocks.authCtx.userId = "user-1";
  });

  it("passes organizationId from auth context to listForOrg (cross-org isolation)", async () => {
    mocks.mockListForOrg.mockResolvedValue({
      items: [],
      total: 0,
      hasMore: false,
    });

    await listRoute(makeListRequest(), listRouteContext());

    expect(mocks.mockListForOrg).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({})
    );
  });

  it("returns 200 with items from the service", async () => {
    const item = buildComponentItem();
    mocks.mockListForOrg.mockResolvedValue({
      items: [item],
      total: 1,
      hasMore: false,
    });

    const response = await listRoute(makeListRequest(), listRouteContext());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0].id).toBe("ac-uuid-1");
  });

  it("returns 200 with empty items when no components exist for org-1", async () => {
    mocks.mockListForOrg.mockResolvedValue({
      items: [],
      total: 0,
      hasMore: false,
    });

    const response = await listRoute(makeListRequest(), listRouteContext());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.items).toHaveLength(0);
  });

  it("uses the caller's org even when org-2 data exists in the service", async () => {
    mocks.authCtx.organizationId = "org-2";
    const org2Item = buildComponentItem({ id: "ac-org2", owner: "Bob" });
    mocks.mockListForOrg.mockResolvedValue({
      items: [org2Item],
      total: 1,
      hasMore: false,
    });

    const response = await listRoute(makeListRequest(), listRouteContext());
    const body = await response.json();

    expect(mocks.mockListForOrg).toHaveBeenCalledWith(
      "org-2",
      expect.anything()
    );
    expect(body.data.items[0].id).toBe("ac-org2");
  });

  it("returns 400 when query params are invalid", async () => {
    const response = await listRoute(
      makeListRequest("?limit=not-a-number"),
      listRouteContext()
    );
    expect(response.status).toBe(400);
  });

  describe("deprecated owner filter alias", () => {
    beforeEach(() => {
      mocks.mockListForOrg.mockResolvedValue({
        items: [],
        total: 0,
        hasMore: false,
      });
    });

    it("normalizes an old-client owner filter onto collaborator", async () => {
      await listRoute(
        makeListRequest("?owner=Ada%20Lovelace"),
        listRouteContext()
      );

      const [, query] = mocks.mockListForOrg.mock.calls[0];
      expect(query.collaborator).toBe("Ada Lovelace");
      expect(query).not.toHaveProperty("owner");
    });

    it("prefers collaborator over owner when a client sends both", async () => {
      await listRoute(
        makeListRequest("?collaborator=Grace%20Hopper&owner=Ada%20Lovelace"),
        listRouteContext()
      );

      const [, query] = mocks.mockListForOrg.mock.calls[0];
      expect(query.collaborator).toBe("Grace Hopper");
    });

    it("treats a blank owner as unset instead of rejecting the old client", async () => {
      const response = await listRoute(
        makeListRequest("?owner="),
        listRouteContext()
      );

      expect(response.status).toBe(200);
      const [, query] = mocks.mockListForOrg.mock.calls[0];
      expect(query.collaborator).toBeUndefined();
    });
  });
});

describe("GET /agent-components/[slug]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
  });

  it("returns 200 with the component detail when found", async () => {
    const detail = {
      ...buildComponentItem(),
      properties: { path: "/path/to/skill", format: "md" },
      prompt: null,
      sessionsTab: [],
      branchesTab: [],
      provenance: [{ computeTargetId: "target-1" }],
      usageSessions: [],
    };
    mocks.mockGetDetailForOrg.mockResolvedValue(detail);

    const slug = "skill::my-skill";
    const response = await detailRoute(
      makeDetailRequest(slug),
      detailRouteContext(slug)
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.id).toBe("ac-uuid-1");
    expect(mocks.mockGetDetailForOrg).toHaveBeenCalledWith(
      "org-1",
      "skill::my-skill"
    );
  });

  it("returns 404 when the component is not found", async () => {
    mocks.mockGetDetailForOrg.mockResolvedValue(null);

    const slug = "skill::nonexistent";
    const response = await detailRoute(
      makeDetailRequest(slug),
      detailRouteContext(slug)
    );

    expect(response.status).toBe(404);
  });

  it("looks up a slug containing a literal percent escape verbatim", async () => {
    mocks.mockGetDetailForOrg.mockResolvedValue(null);

    const literalPercentSlug = "skill::a%20b";
    await detailRoute(
      makeDetailRequest(literalPercentSlug),
      detailRouteContext(literalPercentSlug)
    );

    expect(mocks.mockGetDetailForOrg).toHaveBeenCalledWith(
      "org-1",
      literalPercentSlug
    );
  });

  it("answers a slug with an undecodable percent instead of a 500", async () => {
    const undecodableSlug = "skill::100%-done";
    mocks.mockGetDetailForOrg.mockResolvedValue(null);

    const response = await detailRoute(
      makeDetailRequest(undecodableSlug),
      detailRouteContext(undecodableSlug)
    );

    expect(response.status).toBe(404);
    expect(mocks.mockGetDetailForOrg).toHaveBeenCalledWith(
      "org-1",
      undecodableSlug
    );
  });
});

describe("POST /desktop/components/sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCtx.organizationId = "org-1";
    mocks.authCtx.userId = "user-1";
  });

  it("returns 200 with synced=true on successful sync", async () => {
    const { Result } = await import("@repo/api/src/types/result");
    mocks.mockSync.mockResolvedValue(Result.ok({ synced: true }));

    const response = await syncRoute(
      makeSyncRequest(SYNC_TARGET_ID, buildSyncPayload()),
      listRouteContext()
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.synced).toBe(true);
  });

  it("passes the auth user's organizationId to the sync service (not the payload's)", async () => {
    const { Result } = await import("@repo/api/src/types/result");
    mocks.mockSync.mockResolvedValue(Result.ok({ synced: true }));

    await syncRoute(
      makeSyncRequest(SYNC_TARGET_ID, buildSyncPayload()),
      listRouteContext()
    );

    expect(mocks.mockSync).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        computeTargetId: SYNC_TARGET_ID,
        userId: "user-1",
      })
    );
  });

  it("returns 403 when computeTargetId belongs to a different org", async () => {
    const { Result, Status } = await import("@repo/api/src/types/result");
    mocks.mockSync.mockResolvedValue(Result.err(Status.Forbidden));

    const response = await syncRoute(
      makeSyncRequest(OTHER_ORG_TARGET_ID, buildSyncPayload()),
      listRouteContext()
    );

    expect(response.status).toBe(403);
  });

  it("returns 400 when computeTargetId query param is missing", async () => {
    const response = await syncRoute(
      new NextRequest("http://localhost/desktop/components/sync", {
        method: "POST",
        body: JSON.stringify(buildSyncPayload()),
      }),
      listRouteContext()
    );

    expect(response.status).toBe(400);
  });

  it("calls the sync service with the compute target id and payload", async () => {
    const { Result } = await import("@repo/api/src/types/result");
    mocks.mockSync.mockResolvedValue(Result.ok({ synced: true }));
    const payload = buildSyncPayload();

    await syncRoute(
      makeSyncRequest(SYNC_TARGET_ID, payload),
      listRouteContext()
    );

    expect(mocks.mockSync).toHaveBeenCalledWith(
      expect.objectContaining({
        computeTargetId: SYNC_TARGET_ID,
      })
    );
  });

  it("returns 413 when the request body exceeds the 256 KiB cap", async () => {
    const bigDescription = "x".repeat(300_000);
    const oversized = {
      ...buildSyncPayload(),
      components: [
        { ...buildSyncPayload().components[0], description: bigDescription },
      ],
    };

    const response = await syncRoute(
      makeSyncRequest(SYNC_TARGET_ID, oversized),
      listRouteContext()
    );

    expect(response.status).toBe(413);
    expect(mocks.mockSync).not.toHaveBeenCalled();
  });

  it("returns 400 when the request body is invalid JSON", async () => {
    const request = new NextRequest(
      `http://localhost/desktop/components/sync?computeTargetId=${SYNC_TARGET_ID}`,
      { method: "POST", body: "{not valid json" }
    );

    const response = await syncRoute(request, listRouteContext());

    expect(response.status).toBe(400);
    expect(mocks.mockSync).not.toHaveBeenCalled();
  });
});
