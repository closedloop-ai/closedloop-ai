import {
  AttachmentPurpose,
  CreateInlineImageAttachmentErrorCode,
  INLINE_ATTACHMENT_REF_PREFIX,
} from "@repo/api/src/types/attachment";
import {
  CreateDocumentErrorCode,
  type CreateDocumentInlineImageInput,
  type CreateDocumentRequestBody,
  DocumentType,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES,
} from "@repo/api/src/types/document";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { Result } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  documentsRouteMocks,
  documentsRouteModuleMocks,
  documentsRouteWithAnyAuthOptions,
  makeDocument,
  setDocumentsRouteAuthProvider,
} from "@/__tests__/support/documents/documents-route.test-mocks";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

vi.mock("@/lib/artifact-activity-capture", () =>
  documentsRouteModuleMocks.artifactActivityCapture()
);
vi.mock("@/app/documents/document-service", () =>
  documentsRouteModuleMocks.documentService()
);
vi.mock("@/app/documents/document-list-service", () =>
  documentsRouteModuleMocks.documentListService()
);
vi.mock("@/app/documents/source-linked-plan-service", () =>
  documentsRouteModuleMocks.sourceLinkedPlanService()
);
vi.mock("@/lib/auth/with-any-auth", () =>
  documentsRouteModuleMocks.withAnyAuth()
);
vi.mock("@/lib/identifier-utils", (importOriginal) =>
  documentsRouteModuleMocks.identifierUtils(importOriginal)
);

import { documentService } from "@/app/documents/document-service";
import {
  resolveArtifactIdentifier,
  resolveProjectId,
} from "@/lib/identifier-utils";
import { POST } from "./route";

let mockAuthContext: AuthContext;

describe("POST /documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    setDocumentsRouteAuthProvider(() => mockAuthContext);
    vi.mocked(resolveProjectId).mockImplementation(async (id: string) => id);
    vi.mocked(resolveArtifactIdentifier).mockImplementation(
      async (id: string) => id
    );
    documentsRouteMocks.create.mockResolvedValue(makeDocument());
    documentsRouteMocks.createWithInlineImages.mockResolvedValue(
      Result.ok({
        document: makeDocument(),
        inlineImages: [makeCreatedInlineImage()],
        versionContent: `Content ![Diagram](${INLINE_ATTACHMENT_REF_PREFIX}attachment-1)`,
      })
    );
  });

  it("keeps the content-only create path", async () => {
    mockAuthContext = createTestAuthContext({
      apiKeyScopes: ["write"],
      authMethod: "api_key",
    });

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({ content: "Plain content" }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toMatchObject({
      data: {
        id: "doc-1",
        title: "Created document",
      },
      success: true,
    });
    expect(JSON.stringify(json)).not.toContain("inlineImages");
    expect(json.data.sourceLinkedPlanResult).toBeUndefined();
    expect(documentService.create).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      {
        content: "Plain content",
        projectId: "PRO-44",
        sourceId: undefined,
        title: "Created document",
        type: DocumentType.Feature,
      },
      expect.any(Function),
      undefined,
      NotificationActorKind.Agent
    );
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("creates a project-less org-level DOC: skips resolveProjectId and reaches create with projectId omitted (FEA-4345)", async () => {
    const response = await postDocuments(
      createMockRequest({
        body: {
          content: "",
          title: "Team Handbook",
          type: DocumentType.Doc,
        },
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(200);
    expect(resolveProjectId).not.toHaveBeenCalled();
    expect(documentService.create).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      {
        content: "",
        projectId: undefined,
        sourceId: undefined,
        title: "Team Handbook",
        type: DocumentType.Doc,
      },
      expect.any(Function),
      undefined,
      NotificationActorKind.User
    );
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("keeps over-cap content-only creates on the legacy path when inlineImages is omitted", async () => {
    const content = "x".repeat(
      MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES + 1000
    );

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({ content }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(200);
    expect(documentService.create).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      expect.objectContaining({ content }),
      expect.any(Function),
      undefined,
      NotificationActorKind.User
    );
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("keeps over-cap content-only creates on the legacy path when inlineImages is empty", async () => {
    const content = "x".repeat(
      MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES + 1000
    );

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({ content, inlineImages: [] }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(200);
    expect(documentService.create).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      expect.objectContaining({ content }),
      expect.any(Function),
      undefined,
      NotificationActorKind.User
    );
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("creates inline images for write-scoped API keys with the retired flag absent", async () => {
    mockAuthContext = createTestAuthContext({
      apiKeyScopes: ["write"],
      authMethod: "api_key",
    });

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({
          content: "Content [[diagram]]",
          inlineImages: [makeInlineImageInput()],
        }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json).toMatchObject({
      data: {
        inlineImages: [
          {
            attachmentId: "attachment-1",
            markdownImage: `![Diagram](${INLINE_ATTACHMENT_REF_PREFIX}attachment-1)`,
            placeholder: "[[diagram]]",
          },
        ],
        versionContent: `Content ![Diagram](${INLINE_ATTACHMENT_REF_PREFIX}attachment-1)`,
      },
      success: true,
    });
    expect(JSON.stringify(json)).not.toContain("aW1hZ2U=");
    expect(JSON.stringify(json)).not.toContain('"attachment"');
    expect(JSON.stringify(json)).not.toContain("sizeBytes");
    expect(JSON.stringify(json)).not.toContain("storageKey");
    expect(documentService.createWithInlineImages).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      {
        content: "Content [[diagram]]",
        projectId: "PRO-44",
        sourceId: undefined,
        title: "Created document",
        type: DocumentType.Feature,
      },
      [makeInlineImageInput()],
      expect.any(Function),
      NotificationActorKind.Agent
    );
    expect(documentService.create).not.toHaveBeenCalled();
  });

  it("returns 413 when an inline image create body exceeds the route cap", async () => {
    const content = `${"x".repeat(
      MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES
    )} [[diagram]]`;
    const request = createMockRequest({
      body: makeCreateBody({
        content,
        inlineImages: [makeInlineImageInput()],
      }),
      method: "POST",
      url: "http://localhost:3002/documents",
    });
    const textSpy = vi.spyOn(request, "text");

    const response = await postDocuments(request);

    expect(textSpy).not.toHaveBeenCalled();
    expect(response.status).toBe(413);
    const json = await response.json();
    expect(json).toMatchObject({
      code: CreateDocumentErrorCode.RequestBodyTooLarge,
      details: {
        maxBytes: MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES,
      },
      success: false,
    });
    expect(documentService.create).not.toHaveBeenCalled();
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("returns 413 when an escaped inlineImages key appears after over-cap content", async () => {
    const content = `${"x".repeat(
      MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES
    )} [[diagram]]`;
    const request = createRawJsonRequest(
      makeEscapedInlineImagesCreateBody(content)
    );
    const textSpy = vi.spyOn(request, "text");

    const response = await postDocuments(request);

    expect(textSpy).not.toHaveBeenCalled();
    expect(response.status).toBe(413);
    const json = await response.json();
    expect(json).toMatchObject({
      code: CreateDocumentErrorCode.RequestBodyTooLarge,
      details: {
        maxBytes: MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES,
      },
      success: false,
    });
    expect(documentService.create).not.toHaveBeenCalled();
    expect(documentService.createWithInlineImages).not.toHaveBeenCalled();
  });

  it("maps inline image service failures through the attachment error contract", async () => {
    documentsRouteMocks.createWithInlineImages.mockResolvedValue(
      Result.err({
        code: CreateDocumentErrorCode.InlineImageCreationFailed,
        inlineImageError: {
          code: CreateInlineImageAttachmentErrorCode.InvalidBase64,
        },
        placeholder: "[[diagram]]",
      })
    );

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({
          content: "Content [[diagram]]",
          inlineImages: [makeInlineImageInput()],
        }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json).toMatchObject({
      code: CreateInlineImageAttachmentErrorCode.InvalidBase64,
      success: false,
    });
  });

  it("preserves create cleanup details when mapping inline image attachment failures", async () => {
    documentsRouteMocks.createWithInlineImages.mockResolvedValue(
      Result.err({
        cleanupFailed: true,
        cleanupFailedCount: 1,
        code: CreateDocumentErrorCode.InlineImageCreationFailed,
        documentCleanupFailed: false,
        documentCleanupSkipped: true,
        inlineImageError: {
          code: CreateInlineImageAttachmentErrorCode.InvalidBase64,
        },
        placeholder: "[[diagram]]",
      })
    );

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({
          content: "Content [[diagram]]",
          inlineImages: [makeInlineImageInput()],
        }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json).toMatchObject({
      code: CreateInlineImageAttachmentErrorCode.InvalidBase64,
      details: {
        cleanupFailed: true,
        cleanupFailedCount: 1,
        documentCleanupFailed: false,
        documentCleanupSkipped: true,
        placeholder: "[[diagram]]",
      },
      success: false,
    });
  });

  it("rejects read-only API keys before project or source resolution", async () => {
    mockAuthContext = createTestAuthContext({
      apiKeyScopes: ["read"],
      authMethod: "api_key",
    });

    const response = await postDocuments(
      createMockRequest({
        body: makeCreateBody({ content: "Plain content" }),
        method: "POST",
        url: "http://localhost:3002/documents",
      })
    );

    expect(response.status).toBe(403);
    expect(resolveProjectId).not.toHaveBeenCalled();
    expect(resolveArtifactIdentifier).not.toHaveBeenCalled();
    expect(documentService.create).not.toHaveBeenCalled();
  });

  it("keeps the write-scope override for API-key POST callers", () => {
    expect(documentsRouteWithAnyAuthOptions).toContainEqual({
      requiredScopes: ["write"],
    });
  });
});

function postDocuments(request: NextRequest) {
  return POST(request, createMockRouteContext({}));
}

function createRawJsonRequest(body: string): NextRequest {
  return new NextRequest("http://localhost:3002/documents", {
    body,
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
}

function makeCreateBody(
  overrides: Partial<CreateDocumentRequestBody> = {}
): CreateDocumentRequestBody {
  return {
    content: "Plain content",
    projectId: "PRO-44",
    title: "Created document",
    type: DocumentType.Feature,
    ...overrides,
  };
}

function makeEscapedInlineImagesCreateBody(content: string): string {
  return `{"content":${JSON.stringify(content)},"projectId":"PRO-44","title":"Created document","type":"${DocumentType.Feature}","inline\\u0049mages":[${JSON.stringify(makeInlineImageInput())}]}`;
}

function makeInlineImageInput(
  placeholder = "[[diagram]]"
): CreateDocumentInlineImageInput {
  return {
    altText: "Diagram",
    dataBase64: "aW1hZ2U=",
    filename: "diagram.png",
    mimeType: "image/png",
    placeholder,
  };
}

function makeCreatedInlineImage() {
  return {
    attachment: {
      artifactId: "doc-1",
      createdAt: "2026-07-20T12:00:00.000Z",
      createdById: "test-user-id",
      filename: "diagram.png",
      id: "attachment-1",
      mimeType: "image/png",
      purpose: AttachmentPurpose.Inline,
      sizeBytes: 16,
    },
    attachmentId: "attachment-1",
    attachmentRef: `${INLINE_ATTACHMENT_REF_PREFIX}attachment-1`,
    markdownImage: `![Diagram](${INLINE_ATTACHMENT_REF_PREFIX}attachment-1)`,
    placeholder: "[[diagram]]",
  };
}
