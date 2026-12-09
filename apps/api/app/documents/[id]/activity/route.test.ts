import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { ActivityFeedItemSource } from "@repo/api/src/types/artifact-activity-feed";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import { createTestAuthContext } from "../../../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;

const mockFindById = vi.hoisted(() => vi.fn());
const mockExistsById = vi.hoisted(() => vi.fn());
const mockUpdate = vi.hoisted(() => vi.fn());
const mockListActivityFeedWithComments = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    _options?: { requiredScopes?: ApiKeyScope[] }
  ) => {
    return (request: NextRequest, ctx: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, ctx.params);
  },
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveDocumentId: vi.fn(async (id: string) =>
      id === "missing" ? null : id
    ),
    resolveProjectId: vi.fn(async (id: string) => id),
  };
});

vi.mock("@/app/documents/document-service", () => ({
  documentService: {
    existsById: mockExistsById,
    findById: mockFindById,
    update: mockUpdate,
  },
}));

vi.mock("@/app/documents/artifact-activity-feed-service", () => ({
  artifactActivityFeedService: {
    listActivityFeedWithComments: mockListActivityFeedWithComments,
  },
}));

import { GET } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function req(url: string) {
  return new NextRequest(url, { method: "GET" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
});

describe("GET /documents/[id]/activity", () => {
  it("404s for an id that does not resolve in the org (no leak)", async () => {
    const res = await GET(
      req("http://localhost/documents/missing/activity"),
      ctx("missing")
    );
    expect(res.status).toBe(404);
    expect(mockListActivityFeedWithComments).not.toHaveBeenCalled();
  });

  it("404s when the artifact is not a document in the caller's org", async () => {
    mockExistsById.mockResolvedValue(false);
    const res = await GET(
      req("http://localhost/documents/a1/activity"),
      ctx("a1")
    );
    expect(res.status).toBe(404);
    expect(mockExistsById).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId
    );
    expect(mockListActivityFeedWithComments).not.toHaveBeenCalled();
  });

  it("returns the merged, paginated feed with comments for an in-org artifact", async () => {
    mockExistsById.mockResolvedValue(true);
    mockListActivityFeedWithComments.mockResolvedValue({
      items: [
        { id: "event:e1", source: ActivityFeedItemSource.Event },
        { id: "comment:t1", source: ActivityFeedItemSource.Comment },
      ],
      nextCursor: "CURSOR",
    });

    const res = await GET(
      req("http://localhost/documents/a1/activity?limit=10&cursor=abc"),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.nextCursor).toBe("CURSOR");
    expect(
      json.data.items.map((item: { source: string }) => item.source)
    ).toEqual([ActivityFeedItemSource.Event, ActivityFeedItemSource.Comment]);
    expect(mockListActivityFeedWithComments).toHaveBeenCalledWith({
      organizationId: mockAuthContext.user.organizationId,
      artifactId: "a1",
      cursor: "abc",
      limit: 10,
    });
  });

  // ISS-14848: every page re-checks the document with the minimal lookup, never
  // the full-context hydration.
  it("guards the first and every cursor page with the minimal document check", async () => {
    mockExistsById.mockResolvedValue(true);
    mockListActivityFeedWithComments.mockResolvedValue({
      items: [],
      nextCursor: null,
    });

    const first = await GET(
      req("http://localhost/documents/a1/activity?limit=10"),
      ctx("a1")
    );
    const next = await GET(
      req("http://localhost/documents/a1/activity?limit=10&cursor=PAGE2"),
      ctx("a1")
    );

    expect(first.status).toBe(200);
    expect(next.status).toBe(200);
    expect(mockExistsById).toHaveBeenCalledTimes(2);
    expect(mockFindById).not.toHaveBeenCalled();
    expect(mockListActivityFeedWithComments).toHaveBeenLastCalledWith(
      expect.objectContaining({ artifactId: "a1", cursor: "PAGE2" })
    );
  });

  it("404s a cursor page once the document is gone", async () => {
    mockExistsById.mockResolvedValue(false);
    const res = await GET(
      req("http://localhost/documents/a1/activity?cursor=PAGE2"),
      ctx("a1")
    );
    expect(res.status).toBe(404);
    expect(mockListActivityFeedWithComments).not.toHaveBeenCalled();
  });

  it("rejects an out-of-range limit", async () => {
    mockExistsById.mockResolvedValue(true);
    const res = await GET(
      req("http://localhost/documents/a1/activity?limit=9999"),
      ctx("a1")
    );
    expect(res.status).toBe(400);
    expect(mockListActivityFeedWithComments).not.toHaveBeenCalled();
  });
});
