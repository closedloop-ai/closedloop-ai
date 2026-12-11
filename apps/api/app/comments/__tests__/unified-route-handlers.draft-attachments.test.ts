import {
  AttachmentUploadError,
  AttachmentUploadResponseErrorCode,
  IMAGE_MIME_TYPES,
  MAX_ATTACHMENT_FILE_SIZE_BYTES,
  MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE,
} from "@repo/api/src/types/attachment";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

let mockAuthContext: import("@/lib/auth/with-auth").AuthContext;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context: { params: unknown }) =>
      handler(mockAuthContext, request, context.params),
}));

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

vi.mock("@/app/comments/service/comment-target", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/comments/service/comment-target")
  >()),
  resolveCommentTarget: vi.fn(),
  resolveThreadCommentTarget: vi.fn(),
  resolveCommentIdTarget: vi.fn(),
}));

vi.mock("@/app/comments/service/comment-commands", () => ({
  createThread: vi.fn(),
  reply: vi.fn(),
}));

vi.mock("@/app/comments/service/comment-edit-commands", () => ({
  editComment: vi.fn(),
  deleteComment: vi.fn(),
}));

vi.mock(
  "@/app/comments/service/comment-draft-attachment-commands",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/comments/service/comment-draft-attachment-commands")
    >()),
    createDraftUpload: vi.fn(),
    completeDraftUpload: vi.fn(),
    resolveCommentAttachments: vi.fn(),
  })
);

import { withDb } from "@repo/database";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { POST as draftUploadRoute } from "@/app/artifacts/[id]/comments/attachments/drafts/route";
import { POST as resolveRoute } from "@/app/artifacts/[id]/comments/attachments/resolve/route";
import { POST as createThreadRoute } from "@/app/artifacts/[id]/comments/threads/route";
import { PATCH as editCommentRoute } from "@/app/comments/[commentId]/route";
import { POST as draftCompleteRoute } from "@/app/comments/attachments/drafts/[attachmentId]/complete/route";
import { createThread, reply } from "@/app/comments/service/comment-commands";
import {
  completeDraftUpload,
  createDraftUpload,
  resolveCommentAttachments,
} from "@/app/comments/service/comment-draft-attachment-commands";
import { editComment } from "@/app/comments/service/comment-edit-commands";
import {
  CommentArtifactType,
  resolveCommentIdTarget,
  resolveCommentTarget,
  resolveThreadCommentTarget,
} from "@/app/comments/service/comment-target";
import { POST as replyRoute } from "@/app/comments/threads/[threadId]/replies/route";

const ORG_ID = "0199d0f8-0000-7000-8000-000000000001";
const USER_ID = "0199d0f8-0000-7000-8000-000000000002";
const ARTIFACT_ID = "0199d0f8-0000-7000-8000-000000000003";
const THREAD_ID = "0199d0f8-0000-7000-8000-000000000004";
const COMMENT_ID = "0199d0f8-0000-7000-8000-000000000005";
const ATTACHMENT_ID = "0199d0f8-0000-7000-8000-000000000006";
const BASE = "http://localhost:3002/api";
const [PNG] = IMAGE_MIME_TYPES;
const DRAFT_REQUEST = { name: "shot.png", mimeType: PNG, size: 1024 };
const UPLOAD = {
  attachmentId: ATTACHMENT_ID,
  uploadUrl: "https://upload.test",
  expiresAt: "2026-11-29T12:15:00.000Z",
};

const viewer = { organizationId: ORG_ID, userId: USER_ID };
const target = {
  organizationId: ORG_ID,
  artifactId: ARTIFACT_ID,
  artifactType: CommentArtifactType.Session,
};
const anchor = {
  kind: CommentAnchorKind.Trace,
  traceId: "trace-1",
  turnId: "turn-1",
  row: 0,
  selectedText: "selected",
  sourceText: "selected text",
  startOffset: 0,
  endOffset: 8,
};

const findDraft = vi.fn();

beforeEach(() => {
  mockAuthContext = createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      id: USER_ID,
      organizationId: ORG_ID,
    },
  });
  vi.mocked(resolveCommentTarget).mockResolvedValue(Result.ok(target));
  vi.mocked(resolveThreadCommentTarget).mockResolvedValue(
    Result.ok({ target, source: ThreadSource.Native })
  );
  vi.mocked(resolveCommentIdTarget).mockResolvedValue(
    Result.ok({ target, source: ThreadSource.Native })
  );
  vi.mocked(createDraftUpload).mockResolvedValue(Result.ok(UPLOAD));
  findDraft.mockResolvedValue({ artifactId: ARTIFACT_ID });
  vi.mocked(withDb).mockImplementation((work) =>
    Promise.resolve(
      work({ commentAttachment: { findFirst: findDraft } } as never)
    )
  );
});

async function call(
  handler: (request: never, context: never) => Promise<Response>,
  input: {
    path: string;
    params: Record<string, string>;
    method?: string;
    body?: unknown;
  }
) {
  const response = await handler(
    createMockRequest({
      url: `${BASE}${input.path}`,
      method: input.method ?? "POST",
      body: input.body,
    }) as never,
    createMockRouteContext(input.params) as never
  );
  return {
    status: response.status,
    retryAfter: response.headers.get("Retry-After"),
    body: await response.json(),
  };
}

function postDraft(body: unknown) {
  return call(draftUploadRoute, {
    path: `/artifacts/${ARTIFACT_ID}/comments/attachments/drafts`,
    params: { id: ARTIFACT_ID },
    body,
  });
}

describe("POST /artifacts/:id/comments/attachments/drafts", () => {
  it("resolves the artifact, then starts the draft with the request", async () => {
    const response = await postDraft(DRAFT_REQUEST);

    expect(response).toMatchObject({
      status: 200,
      body: { success: true, data: UPLOAD },
    });
    expect(resolveCommentTarget).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      artifactId: ARTIFACT_ID,
    });
    expect(createDraftUpload).toHaveBeenCalledWith(
      { viewer, target, request: DRAFT_REQUEST },
      undefined
    );
  });

  it.each([
    ["a file type that is not an inline image", { mimeType: "text/plain" }],
    ["an image type off the inline allow-list", { mimeType: "image/svg+xml" }],
    [
      "an image past the size cap",
      { size: MAX_ATTACHMENT_FILE_SIZE_BYTES + 1 },
    ],
    ["an empty name", { name: "" }],
  ])("refuses %s with 400 before starting", async (_label, change) => {
    const response = await postDraft({ ...DRAFT_REQUEST, ...change });

    expect(response.status).toBe(400);
    expect(createDraftUpload).not.toHaveBeenCalled();
  });

  it("answers a denied comment-write grant with 403", async () => {
    vi.mocked(createDraftUpload).mockResolvedValue(
      Result.err(CommentErrorCode.CapabilityDenied)
    );

    const response = await postDraft(DRAFT_REQUEST);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe(CommentErrorCode.CapabilityDenied);
  });

  it("answers a spent upload budget with the document routes' 429", async () => {
    vi.mocked(createDraftUpload).mockResolvedValue(
      Result.err({
        type: AttachmentUploadError.RateLimited,
        retryAfterSeconds: 42,
      })
    );

    const response = await postDraft(DRAFT_REQUEST);

    expect(response.status).toBe(429);
    expect(response.retryAfter).toBe("42");
    expect(response.body.code).toBe(
      AttachmentUploadResponseErrorCode.RateLimited
    );
  });

  it("does not start a draft on an artifact that does not resolve", async () => {
    vi.mocked(resolveCommentTarget).mockResolvedValue(
      Result.err(CommentErrorCode.NotFound)
    );

    const response = await postDraft(DRAFT_REQUEST);

    expect(response.status).toBe(404);
    expect(createDraftUpload).not.toHaveBeenCalled();
  });
});

describe("POST /comments/attachments/drafts/:attachmentId/complete", () => {
  function complete() {
    return call(draftCompleteRoute, {
      path: `/comments/attachments/drafts/${ATTACHMENT_ID}/complete`,
      params: { attachmentId: ATTACHMENT_ID },
    });
  }

  it("locates the viewer's own unbound draft, then completes it on its artifact", async () => {
    vi.mocked(completeDraftUpload).mockResolvedValue(
      Result.ok({ attachmentId: ATTACHMENT_ID })
    );

    const response = await complete();

    expect(response.body).toEqual({
      success: true,
      data: { attachmentId: ATTACHMENT_ID },
    });
    expect(findDraft).toHaveBeenCalledWith({
      where: {
        id: ATTACHMENT_ID,
        commentId: null,
        draftOwnerId: USER_ID,
        artifact: { organizationId: ORG_ID },
      },
      select: { artifactId: true },
    });
    expect(completeDraftUpload).toHaveBeenCalledWith(
      { viewer, target, attachmentId: ATTACHMENT_ID },
      undefined
    );
  });

  it("answers 404 without completing when no such draft is the viewer's", async () => {
    findDraft.mockResolvedValue(null);

    const response = await complete();

    expect(response.status).toBe(404);
    expect(completeDraftUpload).not.toHaveBeenCalled();
  });
});

describe("POST /artifacts/:id/comments/attachments/resolve", () => {
  function resolve(body: unknown) {
    return call(resolveRoute, {
      path: `/artifacts/${ARTIFACT_ID}/comments/attachments/resolve`,
      params: { id: ARTIFACT_ID },
      body,
    });
  }

  it("resolves the artifact, then the requested ids", async () => {
    const images = { images: [], skipped: [] };
    vi.mocked(resolveCommentAttachments).mockResolvedValue(images);

    const response = await resolve({ attachmentIds: [ATTACHMENT_ID] });

    expect(response.body).toEqual({ success: true, data: images });
    expect(resolveCommentAttachments).toHaveBeenCalledWith({
      viewer,
      target,
      attachmentIds: [ATTACHMENT_ID],
    });
  });

  it("answers 404 when the artifact is not served", async () => {
    vi.mocked(resolveCommentAttachments).mockResolvedValue(null);

    const response = await resolve({ attachmentIds: [ATTACHMENT_ID] });

    expect(response.status).toBe(404);
  });

  it.each([
    ["no ids", []],
    ["a non-uuid id", ["att-1"]],
    [
      "more ids than one batch",
      Array.from({ length: MAX_INLINE_IMAGE_RESOLVE_BATCH_SIZE + 1 }, () =>
        crypto.randomUUID()
      ),
    ],
  ])("refuses %s with 400 before resolving", async (_label, attachmentIds) => {
    const response = await resolve({ attachmentIds });

    expect(response.status).toBe(400);
    expect(resolveCommentAttachments).not.toHaveBeenCalled();
  });
});

describe("attachmentIds on the comment write routes", () => {
  const writes = [
    {
      label: "create",
      command: createThread,
      route: createThreadRoute,
      path: `/artifacts/${ARTIFACT_ID}/comments/threads`,
      params: { id: ARTIFACT_ID },
      body: { anchor, body: "note", clientId: "client-1" },
    },
    {
      label: "reply",
      command: reply,
      route: replyRoute,
      path: `/comments/threads/${THREAD_ID}/replies`,
      params: { threadId: THREAD_ID },
      body: { body: "note", clientId: "client-2" },
    },
    {
      label: "edit",
      command: editComment,
      route: editCommentRoute,
      path: `/comments/${COMMENT_ID}`,
      params: { commentId: COMMENT_ID },
      method: "PATCH",
      body: { body: "note", expectedRevision: 0 },
    },
  ] as const;

  it.each(writes)("hands a $label's ids to its command", async (write) => {
    vi.mocked(write.command).mockResolvedValue(Result.ok({ id: THREAD_ID }));

    await call(write.route, {
      ...write,
      body: { ...write.body, attachmentIds: [ATTACHMENT_ID] },
    });

    expect(vi.mocked(write.command).mock.calls[0]?.[0]).toMatchObject({
      attachmentIds: [ATTACHMENT_ID],
    });
  });

  it.each(writes)("hands a $label sent without ids no ids", async (write) => {
    vi.mocked(write.command).mockResolvedValue(Result.ok({ id: THREAD_ID }));

    await call(write.route, write);

    const [input] = vi.mocked(write.command).mock.calls[0] ?? [];
    expect(input?.attachmentIds).toBeUndefined();
  });
});
