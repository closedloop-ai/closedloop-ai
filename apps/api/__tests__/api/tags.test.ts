import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { TagColor } from "@repo/api/src/types/tag";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
} from "@/__tests__/utils/auth-helpers";

const {
  API_KEY_ORG_ID,
  API_KEY_USER_ID,
  SESSION_ORG_ID,
  SESSION_USER_ID,
  withApiKeyAuthMock,
  withAuthMock,
  withDesktopSessionAuthMock,
} = vi.hoisted(() => {
  const apiKeyUser = {
    id: "user-from-api-key",
    organizationId: "org-from-api-key",
  };
  const sessionUser = { id: "user-session", organizationId: "org-session" };
  const dispatch =
    (user: { id: string; organizationId: string }) =>
    (handler: (...args: unknown[]) => Promise<unknown>) =>
    (request: unknown, context: { params?: unknown }) =>
      handler({ user }, request, context?.params);

  return {
    API_KEY_ORG_ID: apiKeyUser.organizationId,
    API_KEY_USER_ID: apiKeyUser.id,
    SESSION_ORG_ID: sessionUser.organizationId,
    SESSION_USER_ID: sessionUser.id,
    withApiKeyAuthMock: vi.fn(
      (
        handler: (...args: unknown[]) => Promise<unknown>,
        _options?: { requiredScopes?: string[] }
      ) => dispatch(apiKeyUser)(handler)
    ),
    withAuthMock: vi.fn((handler: (...args: unknown[]) => Promise<unknown>) =>
      dispatch(sessionUser)(handler)
    ),
    withDesktopSessionAuthMock: vi.fn(
      () => () => Promise.resolve({} as unknown)
    ),
  };
});

vi.mock("@/lib/auth/with-api-key-auth", () => ({
  withApiKeyAuth: withApiKeyAuthMock,
}));

vi.mock("@/lib/auth/with-auth", () => ({ withAuth: withAuthMock }));

vi.mock("@/lib/auth/with-desktop-session-auth", () => ({
  withDesktopSessionAuth: withDesktopSessionAuthMock,
}));

vi.mock("@repo/auth/desktop-session-jwt", () => ({
  isDesktopSessionToken: () => false,
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@/lib/github/artifact-tag-label-reconciliation", () => ({
  reconcileLinkedPullRequestLabelsForArtifact: vi.fn(),
  reconcileLinkedPullRequestLabelsForArtifacts: vi.fn(),
}));

vi.mock("@/app/tags/service", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/app/tags/service")>();
  return {
    ...original,
    tagService: {
      findByOrg: vi.fn(),
      findManyByOrg: vi.fn(),
      findPageByOrg: vi.fn(),
      findByExactName: vi.fn(),
      create: vi.fn(),
    },
  };
});

import { GET, POST } from "@/app/tags/route";
import { DuplicateNameError, tagService } from "@/app/tags/service";

describe("GET /tags", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 500 when the read fails", async () => {
    vi.mocked(tagService.findByOrg).mockRejectedValue(
      new Error("Database error")
    );

    const response = await GET(
      createMockRequest({ url: TAGS_URL }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(500);
    const json = await readJson(response);
    expect(json.success).toBe(false);
    expect(json.error).toBe("Failed to fetch tags");
  });
});

describe("POST /tags", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a tag from a valid body", async () => {
    vi.mocked(tagService.create).mockResolvedValue(tagRow() as never);

    const response = await POST(
      createMockRequest({
        method: "POST",
        body: { name: "Bug", color: TagColor.Red },
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    const json = await readJson(response);
    expect(json.success).toBe(true);
    expect(json.data.name).toBe("Bug");
    expect(tagService.create).toHaveBeenCalledWith(
      SESSION_ORG_ID,
      SESSION_USER_ID,
      { name: "Bug", color: TagColor.Red },
      undefined
    );
  });

  it("returns 400 for a missing name", async () => {
    const response = await POST(
      createMockRequest({ method: "POST", body: {} }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    const json = await readJson(response);
    expect(json.success).toBe(false);
    expect(tagService.create).not.toHaveBeenCalled();
  });

  it("returns 400 for an empty name", async () => {
    const response = await POST(
      createMockRequest({ method: "POST", body: { name: "" } }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(tagService.create).not.toHaveBeenCalled();
  });

  it("maps DuplicateNameError to 409", async () => {
    vi.mocked(tagService.create).mockRejectedValue(
      new DuplicateNameError("Bug")
    );

    const response = await POST(
      createMockRequest({ method: "POST", body: { name: "Bug" } }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(409);
    const json = await readJson(response);
    expect(json.success).toBe(false);
    expect(json.error).toBe("Tag with this name already exists");
  });

  it("maps an unrecognised failure to 500, not 409", async () => {
    vi.mocked(tagService.create).mockRejectedValue(new Error("Database error"));

    const response = await POST(
      createMockRequest({ method: "POST", body: { name: "Bug" } }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(500);
    const json = await readJson(response);
    expect(json.error).toBe("Failed to create tag");
  });
});

describe("/tags API-key scope gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tagService.findByOrg).mockResolvedValue([] as never);
    vi.mocked(tagService.create).mockResolvedValue(tagRow() as never);
  });

  it("requires only the read scope of a GET caller", async () => {
    await GET(
      createMockRequest({ url: TAGS_URL, headers: API_KEY_AUTHORIZATION }),
      createMockRouteContext({})
    );

    const options = withApiKeyAuthMock.mock.calls[0]?.[1];
    expect(options?.requiredScopes).toEqual([ApiKeyScope.Read]);
    expect(options?.requiredScopes).not.toContain(ApiKeyScope.Write);
    expect(options?.requiredScopes).not.toContain(ApiKeyScope.Delete);
  });

  it("requires the write scope of a POST caller", async () => {
    await POST(
      createMockRequest({
        method: "POST",
        body: { name: "Bug" },
        headers: API_KEY_AUTHORIZATION,
      }),
      createMockRouteContext({})
    );

    expect(withApiKeyAuthMock).toHaveBeenCalledWith(expect.any(Function), {
      requiredScopes: [ApiKeyScope.Write],
    });
  });

  it("reads the organization off the authenticated principal, never the request", async () => {
    await POST(
      createMockRequest({
        method: "POST",
        body: { name: "Bug" },
        headers: API_KEY_AUTHORIZATION,
      }),
      createMockRouteContext({})
    );

    expect(tagService.create).toHaveBeenCalledWith(
      API_KEY_ORG_ID,
      API_KEY_USER_ID,
      { name: "Bug" },
      undefined
    );
  });

  it("still serves a Clerk session caller", async () => {
    await GET(createMockRequest({ url: TAGS_URL }), createMockRouteContext({}));

    expect(withApiKeyAuthMock).not.toHaveBeenCalled();
    expect(withAuthMock).toHaveBeenCalled();
    expect(tagService.findByOrg).toHaveBeenCalledWith(SESSION_ORG_ID);
  });
});

const TAGS_URL = "http://localhost:3002/tags";
const API_KEY_AUTHORIZATION = { authorization: "Bearer sk_live_test" };

function tagRow(overrides?: Record<string, unknown>) {
  return {
    id: "tag-1",
    name: "Bug",
    color: TagColor.Red,
    organizationId: SESSION_ORG_ID,
    createdById: SESSION_USER_ID,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-02T00:00:00Z"),
    createdBy: {
      id: SESSION_USER_ID,
      email: "test@example.com",
      firstName: "Test",
      lastName: "User",
      avatarUrl: null,
    },
    _count: { tagProjects: 0, tagArtifacts: 2 },
    ...overrides,
  };
}

function readJson(response: unknown) {
  return (response as Response).json();
}
