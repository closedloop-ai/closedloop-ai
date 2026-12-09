import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { JsonNull: "DbNull" },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context: { params: Promise<unknown> }) =>
      handler(
        { user: { id: "user-1", organizationId: "org-1" } },
        request,
        context.params
      ),
}));

vi.mock("@/lib/identifier-utils", () => ({
  resolveDocumentId: vi.fn(),
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: {
    findById: vi.fn(),
    findByIdSimple: vi.fn(),
  },
}));

vi.mock("@/app/comments/service/legacy-document-thread-adapter", () => ({
  documentThreadAdapter: { createThread: vi.fn(), listThreads: vi.fn() },
}));

import {
  DOCUMENT_THREAD_REQUEST_MAX_BYTES,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import { Result } from "@repo/api/src/types/result";
import { documentThreadAdapter } from "@/app/comments/service/legacy-document-thread-adapter";
import { GET, POST } from "@/app/documents/[id]/threads/route";
import { documentService } from "@/app/documents/document-service";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  createMockRequest,
  createMockRouteContext,
} from "../utils/auth-helpers";

function makeRequest(body: unknown) {
  return createMockRequest({
    url: "http://localhost:3002/artifacts/PRD-7/threads",
    method: "POST",
    body,
  });
}

function makeParams(id = "PRD-7") {
  return createMockRouteContext({ id });
}

describe("POST /artifacts/:id/threads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates thread and returns threadId/commentId on valid request", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      id: "artifact-uuid",
      slug: "PRD-7",
      latestVersion: 1,
    } as never);
    vi.mocked(documentThreadAdapter.createThread).mockResolvedValue(
      Result.ok({ threadId: "th_123", commentId: "cm_456" })
    );

    const response = await POST(
      makeRequest({ body: "Hello", anchorText: "Summary" }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json).toEqual({
      success: true,
      data: { threadId: "th_123", commentId: "cm_456" },
    });
    expect(
      vi.mocked(documentThreadAdapter.createThread).mock.calls[0]?.[0]
    ).toEqual({
      viewer: { organizationId: "org-1", userId: "user-1" },
      document: { id: "artifact-uuid", slug: "PRD-7", latestVersion: 1 },
      body: "Hello",
      anchorText: "Summary",
      mentions: undefined,
    });
  });

  describe("mentions", () => {
    const MENTIONED_USER = "11111111-1111-4111-8111-111111111111";
    const OTHER_USER = "22222222-2222-4222-8222-222222222222";

    beforeEach(() => {
      vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
      vi.mocked(documentService.findById).mockResolvedValue({
        id: "artifact-uuid",
        slug: "PRD-7",
        latestVersion: 1,
      } as never);
    });

    it("forwards mentions to an org on the unified store", async () => {
      vi.mocked(documentThreadAdapter.createThread).mockResolvedValue(
        Result.ok({ threadId: "th_1", commentId: "cm_1" })
      );

      const response = await POST(
        makeRequest({
          body: "Please look, @Saffi and @Cosimo",
          mentions: [MENTIONED_USER, OTHER_USER],
        }),
        makeParams()
      );

      expect(response.status).toBe(200);
      expect(
        vi.mocked(documentThreadAdapter.createThread).mock.calls[0]?.[0]
      ).toMatchObject({
        body: "Please look, @Saffi and @Cosimo",
        mentions: [MENTIONED_USER, OTHER_USER],
      });
    });

    it("forwards mentions on an anchored comment", async () => {
      vi.mocked(documentThreadAdapter.createThread).mockResolvedValue(
        Result.ok({ threadId: "th_1", commentId: "cm_1" })
      );

      await POST(
        makeRequest({
          body: "Here, @Saffi",
          anchorText: "Summary",
          mentions: [MENTIONED_USER],
        }),
        makeParams()
      );

      expect(
        vi.mocked(documentThreadAdapter.createThread).mock.calls[0]?.[0]
      ).toMatchObject({ anchorText: "Summary", mentions: [MENTIONED_USER] });
    });

    it("passes no mentions for a plain-text call", async () => {
      vi.mocked(documentThreadAdapter.createThread).mockResolvedValue(
        Result.ok({ threadId: "th_1", commentId: "cm_1" })
      );

      await POST(makeRequest({ body: "Hello" }), makeParams());

      const input = vi.mocked(documentThreadAdapter.createThread).mock
        .calls[0]?.[0];
      expect(input?.mentions).toBeUndefined();
    });

    it("returns 400 and writes nothing when mentions is not a list of ids", async () => {
      const response = await POST(
        makeRequest({ body: "Hello", mentions: "Saffi" }),
        makeParams()
      );

      expect(response.status).toBe(400);
      expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
    });

    it("returns 400 and writes nothing when a malformed id sits beside a member's", async () => {
      const response = await POST(
        makeRequest({
          body: "Hello @Saffi",
          mentions: [MENTIONED_USER, "not-a-uuid"],
        }),
        makeParams()
      );

      expect(response.status).toBe(400);
      expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
    });
  });

  it("returns 404 when resolveDocumentId returns null", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await POST(
      makeRequest({ body: "Hello", anchorText: "Summary" }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(404);
    expect(json.success).toBe(false);
  });

  it("answers 500 when the create throws", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);
    vi.mocked(documentThreadAdapter.createThread).mockRejectedValue(
      new Error("Unknown error")
    );

    const response = await POST(
      makeRequest({ body: "Hello", anchorText: "Summary" }),
      makeParams()
    );

    expect(response.status).toBe(500);
  });

  it("ignores userId in request body and always uses authenticated user.id", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);
    vi.mocked(documentThreadAdapter.createThread).mockResolvedValue(
      Result.ok({ threadId: "th_123", commentId: "cm_456" })
    );

    await POST(
      makeRequest({
        body: "Hello",
        anchorText: "Summary",
        userId: "attacker-id",
      }),
      makeParams()
    );

    expect(
      vi.mocked(documentThreadAdapter.createThread).mock.calls[0]?.[0].viewer
    ).toEqual({ organizationId: "org-1", userId: "user-1" });
  });

  it("returns 400 when body field is missing from request", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);

    const response = await POST(
      makeRequest({ anchorText: "Summary" }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.success).toBe(false);
    expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
  });

  it("returns 400 when body is an empty string", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);

    const response = await POST(makeRequest({ body: "" }), makeParams());
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.success).toBe(false);
    expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
  });

  it("returns 400 when anchorText is an empty string", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);

    const response = await POST(
      makeRequest({ body: "Hello", anchorText: "" }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.success).toBe(false);
    expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
  });

  it("returns 413 when request body exceeds DOCUMENT_THREAD_REQUEST_MAX_BYTES, calls no service", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findById).mockResolvedValue({
      slug: "PRD-7",
    } as never);

    const oversizedBodyText = "x".repeat(DOCUMENT_THREAD_REQUEST_MAX_BYTES + 1);
    const response = await POST(
      makeRequest({ body: oversizedBodyText }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(413);
    expect(json.success).toBe(false);
    expect(documentThreadAdapter.createThread).not.toHaveBeenCalled();
  });
});

describe("GET /artifacts/:id/threads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns document threads without GitHub-only projection fields", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findByIdSimple).mockResolvedValue({
      slug: "PRD-7",
    } as never);
    vi.mocked(documentThreadAdapter.listThreads).mockResolvedValue([
      {
        id: "thread-1",
        organizationId: "org-1",
        source: "LIVEBLOCKS",
        externalId: "external-thread-1",
        roomId: "room-1",
        artifactId: "artifact-uuid",
        status: "OPEN",
        metadata: null,
        createdAtVersion: null,
        resolvedAt: null,
        resolvedById: null,
        createdById: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        resolvedBy: null,
        createdBy: null,
        comments: [
          {
            id: "comment-1",
            threadId: "thread-1",
            authorId: "user-1",
            body: {},
            plainText: "hello",
            externalId: null,
            editedAt: null,
            deletedAt: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            reactions: [],
            attachments: [],
          },
        ],
      },
    ]);

    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/artifacts/PRD-7/threads",
        method: "GET",
      }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.data).toEqual([
      {
        id: "thread-1",
        organizationId: "org-1",
        source: "LIVEBLOCKS",
        externalId: "external-thread-1",
        roomId: "room-1",
        artifactId: "artifact-uuid",
        status: "OPEN",
        metadata: null,
        createdAtVersion: null,
        resolvedAt: null,
        resolvedById: null,
        createdById: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        resolvedBy: null,
        createdBy: null,
        comments: [
          {
            id: "comment-1",
            threadId: "thread-1",
            authorId: "user-1",
            body: {},
            plainText: "hello",
            externalId: null,
            editedAt: null,
            deletedAt: null,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
            reactions: [],
            attachments: [],
          },
        ],
      },
    ]);
    const serializedData = JSON.stringify(json.data);
    expect(serializedData).not.toContain("githubProjection");
    expect(serializedData).not.toContain("pullRequestDetailId");
    expect(serializedData).not.toContain("threadKind");
    expect(serializedData).not.toContain("rootCommentId");
    expect(serializedData).not.toContain("reviewThreadId");
    expect(serializedData).not.toContain("githubCommentId");
    expect(serializedData).not.toContain("githubInReplyToCommentId");
    expect(serializedData).not.toContain("githubDeletedAt");
    expect(serializedData).not.toContain("lastSyncedAt");
    expect(documentThreadAdapter.listThreads).toHaveBeenCalledWith(
      "org-1",
      "artifact-uuid",
      { source: undefined, status: undefined }
    );
  });

  it("passes source and status filters to the adapter", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
    vi.mocked(documentService.findByIdSimple).mockResolvedValue({
      slug: "PRD-7",
    } as never);
    vi.mocked(documentThreadAdapter.listThreads).mockResolvedValue([]);

    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/artifacts/PRD-7/threads?source=NATIVE&status=OPEN",
        method: "GET",
      }),
      makeParams()
    );

    expect(response.status).toBe(200);
    expect(documentThreadAdapter.listThreads).toHaveBeenCalledWith(
      "org-1",
      "artifact-uuid",
      { source: ThreadSource.Native, status: ThreadStatus.Open }
    );
  });

  it("returns 404 for non-document UUIDs before reading comment threads", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue("branch-artifact-uuid");
    vi.mocked(documentService.findByIdSimple).mockResolvedValue(null);

    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/artifacts/branch-artifact-uuid/threads",
        method: "GET",
      }),
      makeParams("branch-artifact-uuid")
    );
    const json = await response.json();

    expect(response.status).toBe(404);
    expect(json.success).toBe(false);
    expect(documentService.findByIdSimple).toHaveBeenCalledWith(
      "branch-artifact-uuid",
      "org-1"
    );
    expect(documentThreadAdapter.listThreads).not.toHaveBeenCalled();
  });
});
