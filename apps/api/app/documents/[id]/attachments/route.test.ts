import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { AttachmentPurpose } from "@repo/api/src/types/attachment";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

let mockAuthContext: AuthContext;
const mockLog = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  flush: vi.fn(async () => undefined),
}));

vi.mock("@repo/observability/log", () => ({ log: mockLog }));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options?: unknown
  ) => {
    return (request: Request, context: { params: Promise<{ id: string }> }) => {
      const requiredScopes = (
        options as { requiredScopes?: ApiKeyScope[] } | undefined
      )?.requiredScopes ?? ["write"];
      if (
        mockAuthContext.authMethod === "api_key" &&
        !requiredScopes.every((scope) =>
          mockAuthContext.apiKeyScopes?.includes(scope)
        )
      ) {
        return Response.json(
          { success: false, error: "Forbidden" },
          { status: 403 }
        );
      }
      return handler(mockAuthContext, request, context.params);
    };
  },
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveDocumentId: vi.fn(async (id: string) => id),
  };
});

vi.mock("@/app/documents/attachments-service", () => ({
  DOCUMENT_NOT_FOUND_ERROR: "Document not found",
  INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR: "Invalid inline attachment upload",
  attachmentsService: {
    listByDocument: vi.fn(),
    requestDirectUpload: vi.fn(),
  },
}));

import {
  attachmentsService,
  DOCUMENT_NOT_FOUND_ERROR,
  INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR,
} from "@/app/documents/attachments-service";
import { resolveDocumentId } from "@/lib/identifier-utils";
import { DEFAULT_REQUEST_MAX_BYTES } from "@/lib/route-utils";
import { GET, POST } from "./route";

describe("POST /documents/:id/attachments — rejection diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(resolveDocumentId).mockImplementation(async (id: string) => id);
  });

  it("logs the reason for a plain context attachment on an unresolved document", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await POST(
      createMockRequest({
        body: {
          filename: "report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/missing/attachments",
      }),
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload document not found",
      expect.objectContaining({
        documentId: "missing",
        mimeType: "application/pdf",
        reason: "document_not_found",
      })
    );
    const json = await response.json();
    expect(json.error).toBe("Document not found");
  });

  it("logs a warning when an inline attachment attempt names a document that does not resolve", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await POST(
      createMockRequest({
        body: {
          filename: "diagram.png",
          mimeType: "image/png",
          purpose: AttachmentPurpose.Inline,
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/missing/attachments",
      }),
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload document not found",
      expect.objectContaining({
        documentId: "missing",
        mimeType: "image/png",
        purpose: AttachmentPurpose.Inline,
        sizeBytes: 10,
        reason: "document_not_found",
      })
    );
  });

  it("logs the reason with no diagnostics when the body is unparsable", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);
    const request = createMockRequest({
      method: "POST",
      url: "http://localhost:3002/documents/missing/attachments",
    });
    const response = await POST(
      request,
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload document not found",
      { documentId: "missing", reason: "document_not_found" }
    );
  });

  it("drops non-string mimeType and non-number sizeBytes from the logged diagnostics", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await POST(
      createMockRequest({
        body: {
          filename: "diagram.png",
          mimeType: 123,
          purpose: AttachmentPurpose.Inline,
          sizeBytes: "not-a-number",
        },
        method: "POST",
        url: "http://localhost:3002/documents/missing/attachments",
      }),
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload document not found",
      expect.objectContaining({
        documentId: "missing",
        purpose: AttachmentPurpose.Inline,
        reason: "document_not_found",
      })
    );
    const loggedDiagnostics = mockLog.warn.mock.calls[0][1];
    expect(loggedDiagnostics.mimeType).toBeUndefined();
    expect(loggedDiagnostics.sizeBytes).toBeUndefined();
  });

  it("logs the reason with no diagnostics for a non-object JSON body", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);
    const request = new NextRequest(
      "http://localhost:3002/documents/missing/attachments",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(["not", "an", "object"]),
      }
    );

    const response = await POST(
      request,
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload document not found",
      { documentId: "missing", reason: "document_not_found" }
    );
  });

  it("logs a warning when an inline attachment attempt fails body validation", async () => {
    const response = await POST(
      createMockRequest({
        body: {
          filename: "diagram.pdf",
          mimeType: "application/pdf",
          purpose: AttachmentPurpose.Inline,
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload validation rejected",
      expect.objectContaining({
        documentId: "FEA-42",
        mimeType: "application/pdf",
        purpose: AttachmentPurpose.Inline,
        sizeBytes: 10,
        reason: "validation_rejected",
      })
    );
  });

  it("logs the failing field paths and codes, without their values, when body validation rejects", async () => {
    const response = await POST(
      createMockRequest({
        body: {
          filename: "report.exe",
          mimeType: "application/x-invalid",
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload validation rejected",
      {
        documentId: "FEA-42",
        mimeType: "application/x-invalid",
        sizeBytes: 10,
        reason: "validation_rejected",
        issues: [{ path: "mimeType", code: "invalid_value" }],
      }
    );
  });

  it("logs payload_too_large, not validation_rejected, when the body exceeds the request cap", async () => {
    const response = await POST(
      rawBodyRequest(
        JSON.stringify({ filename: "a".repeat(DEFAULT_REQUEST_MAX_BYTES) })
      ),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(413);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload validation rejected",
      { documentId: "FEA-42", reason: "payload_too_large" }
    );
  });

  it("logs malformed_json, not validation_rejected, when the body is not JSON", async () => {
    const response = await POST(
      rawBodyRequest("{not json"),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload validation rejected",
      { documentId: "FEA-42", reason: "malformed_json" }
    );
  });

  it("logs the reason for a plain context attachment that fails body validation", async () => {
    const response = await POST(
      createMockRequest({
        body: {
          filename: "report.exe",
          mimeType: "application/x-invalid",
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    expect(mockLog.warn).toHaveBeenCalledWith(
      "[documents/attachments] Attachment upload validation rejected",
      expect.objectContaining({
        documentId: "FEA-42",
        mimeType: "application/x-invalid",
        reason: "validation_rejected",
      })
    );
  });
});

describe("POST /documents/:id/attachments — thrown-error classification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(resolveDocumentId).mockImplementation(async (id: string) => id);
  });

  it("maps a thrown document-not-found error from the service to a 404", async () => {
    vi.mocked(attachmentsService.requestDirectUpload).mockRejectedValue(
      new Error(DOCUMENT_NOT_FOUND_ERROR)
    );

    const response = await POST(
      createMockRequest({
        body: {
          filename: "report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(404);
    const json = await response.json();
    expect(json.error).toBe("Document not found");
  });

  it("maps a thrown invalid-inline-upload error from the service to a 400", async () => {
    vi.mocked(attachmentsService.requestDirectUpload).mockRejectedValue(
      new Error(INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR)
    );

    const response = await POST(
      createMockRequest({
        body: {
          filename: "diagram.png",
          mimeType: "image/png",
          purpose: AttachmentPurpose.Inline,
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json).toMatchObject({
      success: false,
      error: INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR,
    });
  });

  it("falls back to a generic 500 for an unrelated thrown error", async () => {
    vi.mocked(attachmentsService.requestDirectUpload).mockRejectedValue(
      new Error("connection reset")
    );

    const response = await POST(
      createMockRequest({
        body: {
          filename: "report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 10,
        },
        method: "POST",
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(500);
    const json = await response.json();
    expect(json.error).toBe("Failed to create attachment");
  });
});

describe("GET /documents/:id/attachments — query and resolution branches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(resolveDocumentId).mockImplementation(async (id: string) => id);
  });

  it("rejects a query string carrying an unsupported purpose value", async () => {
    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/documents/FEA-42/attachments?purpose=bogus",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(400);
    expect(resolveDocumentId).not.toHaveBeenCalled();
    expect(attachmentsService.listByDocument).not.toHaveBeenCalled();
  });

  it("returns 404 without listing attachments when the document does not resolve", async () => {
    vi.mocked(resolveDocumentId).mockResolvedValue(null);

    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/documents/missing/attachments",
      }),
      createMockRouteContext({ id: "missing" })
    );

    expect(response.status).toBe(404);
    expect(attachmentsService.listByDocument).not.toHaveBeenCalled();
    const json = await response.json();
    expect(json.error).toBe("Document not found");
  });

  it("maps an unrelated service failure to a generic 500, not a 404", async () => {
    vi.mocked(attachmentsService.listByDocument).mockRejectedValue(
      new Error("connection reset")
    );

    const response = await GET(
      createMockRequest({
        url: "http://localhost:3002/documents/FEA-42/attachments",
      }),
      createMockRouteContext({ id: "FEA-42" })
    );

    expect(response.status).toBe(500);
    const json = await response.json();
    expect(json.error).toBe("Failed to list attachments");
  });
});

function rawBodyRequest(body: string): NextRequest {
  return new NextRequest("http://localhost:3002/documents/FEA-42/attachments", {
    body,
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}
