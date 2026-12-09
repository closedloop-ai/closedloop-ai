import {
  GitHubCommentThreadKind,
  PullRequestCommentLane,
  PullRequestCommentLaneStatus,
} from "@repo/database/generated/enums";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  GitHubCommentThreadKind,
  PullRequestCommentLane,
  PullRequestCommentLaneStatus,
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
    findByIdSimple: vi.fn(),
  },
}));

vi.mock(
  "@/app/comments/service/legacy-document-thread-adapter",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    documentThreadAdapter: {
      replyToThread: vi.fn(),
      resolveThread: vi.fn(),
      reopenThread: vi.fn(),
    },
  })
);

import { ThreadStatus } from "@repo/api/src/types/comment";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { documentThreadAdapter } from "@/app/comments/service/legacy-document-thread-adapter";
import { POST as REPLY_POST } from "@/app/documents/[id]/threads/[threadId]/replies/route";
import { POST as RESOLVE_POST } from "@/app/documents/[id]/threads/[threadId]/resolve/route";
import { POST as UNRESOLVE_POST } from "@/app/documents/[id]/threads/[threadId]/unresolve/route";
import { documentService } from "@/app/documents/document-service";
import { resolveDocumentId } from "@/lib/identifier-utils";
import {
  createMockRequest,
  createMockRouteContext,
} from "../utils/auth-helpers";

function replyRequest(body: unknown) {
  return createMockRequest({
    url: "http://localhost:3002/documents/PRD-7/threads/th_1/replies",
    method: "POST",
    body,
  });
}

function emptyRequest() {
  return createMockRequest({
    url: "http://localhost:3002/documents/PRD-7/threads/th_1/resolve",
    method: "POST",
  });
}

function makeParams(id = "PRD-7", threadId = "th_1") {
  return createMockRouteContext({ id, threadId });
}

function stubResolvableArtifact() {
  vi.mocked(resolveDocumentId).mockResolvedValue("artifact-uuid");
  vi.mocked(documentService.findByIdSimple).mockResolvedValue({
    slug: "PRD-7",
  } as never);
}

describe("POST /documents/:id/threads/:threadId/replies", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a reply for anyone with view access and returns threadId/commentId", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.replyToThread).mockResolvedValue(
      Result.ok({ threadId: "th_1", commentId: "cm_reply" })
    );

    const response = await REPLY_POST(
      replyRequest({ body: "A reply" }),
      makeParams()
    );
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json).toEqual({
      success: true,
      data: { threadId: "th_1", commentId: "cm_reply" },
    });
    expect(
      vi.mocked(documentThreadAdapter.replyToThread).mock.calls[0]?.[0]
    ).toEqual({
      viewer: { organizationId: "org-1", userId: "user-1" },
      artifactId: "artifact-uuid",
      threadId: "th_1",
      body: "A reply",
    });
  });

  it("returns 404 when the document does not resolve in the caller's org", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await REPLY_POST(
      replyRequest({ body: "A reply" }),
      makeParams()
    );

    expect(response.status).toBe(404);
    expect(documentThreadAdapter.replyToThread).not.toHaveBeenCalled();
  });

  it("returns 404 when the thread is not on this document (cross-doc/cross-org)", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.replyToThread).mockResolvedValue(
      Result.err(CommentErrorCode.NotFound)
    );

    const response = await REPLY_POST(
      replyRequest({ body: "A reply" }),
      makeParams()
    );

    expect(response.status).toBe(404);
  });

  it("returns 400 on an empty body without calling the service", async () => {
    stubResolvableArtifact();

    const response = await REPLY_POST(replyRequest({ body: "" }), makeParams());

    expect(response.status).toBe(400);
    expect(documentThreadAdapter.replyToThread).not.toHaveBeenCalled();
  });
});

describe("POST /documents/:id/threads/:threadId/resolve (participant-resolve)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves when the adapter permits the caller (author or participant)", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.resolveThread).mockResolvedValue(
      Result.ok({ status: ThreadStatus.Resolved })
    );

    const response = await RESOLVE_POST(emptyRequest(), makeParams());
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json).toEqual({
      success: true,
      data: { status: ThreadStatus.Resolved },
    });
    expect(
      vi.mocked(documentThreadAdapter.resolveThread).mock.calls[0]?.[0]
    ).toEqual({
      viewer: { organizationId: "org-1", userId: "user-1" },
      artifactId: "artifact-uuid",
      threadId: "th_1",
    });
  });

  it("returns 403 when the adapter forbids the caller (non-participant)", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.resolveThread).mockResolvedValue(
      Result.err(CommentErrorCode.CapabilityDenied)
    );

    const response = await RESOLVE_POST(emptyRequest(), makeParams());
    const json = await response.json();

    expect(response.status).toBe(403);
    expect(json.success).toBe(false);
  });

  it("returns 404 when the thread is not on this document", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.resolveThread).mockResolvedValue(
      Result.err(CommentErrorCode.NotFound)
    );

    const response = await RESOLVE_POST(emptyRequest(), makeParams());

    expect(response.status).toBe(404);
  });
});

describe("POST /documents/:id/threads/:threadId/unresolve", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reopens when the caller is the thread author", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.reopenThread).mockResolvedValue(
      Result.ok({ status: ThreadStatus.Open })
    );

    const response = await UNRESOLVE_POST(emptyRequest(), makeParams());
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json).toEqual({
      success: true,
      data: { status: ThreadStatus.Open },
    });
    expect(
      vi.mocked(documentThreadAdapter.reopenThread).mock.calls[0]?.[0]
    ).toEqual({
      viewer: { organizationId: "org-1", userId: "user-1" },
      artifactId: "artifact-uuid",
      threadId: "th_1",
    });
  });

  it("returns 403 when the adapter denies the reopen capability", async () => {
    stubResolvableArtifact();
    vi.mocked(documentThreadAdapter.reopenThread).mockResolvedValue(
      Result.err(CommentErrorCode.CapabilityDenied)
    );

    const response = await UNRESOLVE_POST(emptyRequest(), makeParams());

    expect(response.status).toBe(403);
  });
});
