import { Result, Status } from "@repo/api/src/types/result";
import { exportDocAsMarkdown, getDocName } from "@repo/google";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/documents/[id]/context-attachments/gdrive/route";
import {
  ContextDocumentErrorCode,
  contextDocumentService,
} from "@/app/documents/context-document-service";
import { documentService } from "@/app/documents/document-service";
import type { AuthContext } from "@/lib/auth/with-auth";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

// into the RESPONSE BODY rather than the log. googleapis quotes the

const LIVE_ACCESS_TOKEN = "ya29.a0AfB_bZlFAKEtokenVALUE1234567890abcdefXYZ";
const PROJECT_ID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

let mockAuthContext: AuthContext;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...handlerArgs: unknown[]) => unknown) =>
    (request: { params?: unknown }, context: { params?: unknown }) =>
      handler(mockAuthContext, request, context.params),
}));

vi.mock("@/lib/identifier-utils", () => ({
  resolveDocumentId: vi.fn((id: string) => Promise.resolve(id)),
}));

vi.mock("@repo/google", () => ({
  getDocName: vi.fn(),
  exportDocAsMarkdown: vi.fn(),
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: {
    findById: vi.fn(),
  },
}));

vi.mock("@/app/documents/context-document-service", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/documents/context-document-service")
  >()),
  contextDocumentService: { createWithContent: vi.fn() },
}));

vi.mock("@/app/integrations/google/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/integrations/google/service")>();
  return {
    ...actual,
    googleService: { getIntegration: vi.fn() },
    ensureValidAccessToken: vi.fn(),
  };
});

const { ensureValidAccessToken, googleService, MAX_CONTENT_BYTES } =
  await import("@/app/integrations/google/service");

type GdriveImportOutcome = {
  status: number;
  json: Record<string, unknown>;

  body: string;
};

async function postGdriveImport(
  docIds: string[] = ["doc-1"]
): Promise<GdriveImportOutcome> {
  const response = await POST(
    createMockRequest({
      method: "POST",
      url: "http://localhost:3002/api/artifacts/artifact-1/context-attachments/gdrive",
      body: { docIds, projectId: PROJECT_ID },
    }),
    createMockRouteContext({ id: "artifact-1" })
  );
  const json = (await response.json()) as Record<string, unknown>;
  return { status: response.status, json, body: JSON.stringify(json) };
}

describe("POST /documents/:id/context-attachments/gdrive — client error sanitization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(documentService.findById).mockResolvedValue({
      id: "artifact-1",
      projectId: "project-1",
    } as never);
    vi.mocked(googleService.getIntegration).mockResolvedValue({
      id: "integration-1",
    } as never);
    vi.mocked(ensureValidAccessToken).mockResolvedValue({
      success: true,
      accessToken: LIVE_ACCESS_TOKEN,
    } as never);
  });

  it("never returns the raw googleapis message when it quotes a live ya29. token", async () => {
    vi.mocked(getDocName).mockRejectedValue(
      new Error(
        `Request failed with status code 403: invalid authentication credential Authorization: ${LIVE_ACCESS_TOKEN}`
      )
    );
    vi.mocked(exportDocAsMarkdown).mockRejectedValue(
      new Error("Request failed with status code 403")
    );

    const { status, json, body } = await postGdriveImport();

    expect(status).toBe(200);
    expect(body).not.toContain(LIVE_ACCESS_TOKEN);
    expect(body).not.toContain("ya29.");
    expect(body).not.toContain("invalid authentication credential");

    expect(json.data).toEqual({
      results: [
        {
          docId: "doc-1",
          error: "Unable to access document (permission denied)",
        },
      ],
    });
  });

  it("falls back to the generic message for an unclassified failure, dropping its text", async () => {
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockRejectedValue(
      new Error(`socket hang up while bearing token ${LIVE_ACCESS_TOKEN}`)
    );

    const { status, json, body } = await postGdriveImport();

    expect(status).toBe(200);
    expect(body).not.toContain(LIVE_ACCESS_TOKEN);
    expect(body).not.toContain("socket hang up");
    expect(json.data).toEqual({
      results: [{ docId: "doc-1", error: "Failed to import document" }],
    });
  });

  it("sanitizes a failure thrown by the create-and-link step, not just the Google calls", async () => {
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockResolvedValue("# body" as never);
    vi.mocked(contextDocumentService.createWithContent).mockRejectedValue(
      new Error(`link failed: File not found for ${LIVE_ACCESS_TOKEN}`)
    );

    const { status, json, body } = await postGdriveImport();

    expect(status).toBe(200);
    expect(body).not.toContain(LIVE_ACCESS_TOKEN);
    expect(json.data).toEqual({
      results: [{ docId: "doc-1", error: "Document not found" }],
    });
  });

  it("reports the generic failure when the link is refused as a Result", async () => {
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockResolvedValue("# body" as never);
    vi.mocked(contextDocumentService.createWithContent).mockResolvedValue(
      Result.err({
        code: ContextDocumentErrorCode.LinkRejected,
        cause: Status.Conflict,
      })
    );

    const { status, json } = await postGdriveImport();

    expect(status).toBe(200);
    expect(json.data).toEqual({
      results: [{ docId: "doc-1", error: "Failed to import document" }],
    });
  });

  it("logs the raw failure server-side while the response stays sanitized", async () => {
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockRejectedValue(
      new Error("socket hang up after 3 retries")
    );

    const { json } = await postGdriveImport();

    expect(logError).toHaveBeenCalledWith(
      "[gdrive-context] Failed to import doc",
      expect.objectContaining({
        docId: "doc-1",
        organizationId: mockAuthContext.user.organizationId,
        error: expect.stringContaining("socket hang up after 3 retries"),
      })
    );
    expect(json.data).toEqual({
      results: [{ docId: "doc-1", error: "Failed to import document" }],
    });
  });
});

describe("POST /documents/:id/context-attachments/gdrive — content byte cap", () => {
  const MULTIBYTE_CHARACTER_COUNT = Math.ceil(MAX_CONTENT_BYTES / 3) * 2;
  const MULTIBYTE_DOC = "あ".repeat(MULTIBYTE_CHARACTER_COUNT);

  const EXPECTED_CHARACTERS = Math.floor(MAX_CONTENT_BYTES / 3);

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(documentService.findById).mockResolvedValue({
      id: "artifact-1",
      projectId: "project-1",
    } as never);
    vi.mocked(googleService.getIntegration).mockResolvedValue({
      id: "integration-1",
    } as never);
    vi.mocked(ensureValidAccessToken).mockResolvedValue({
      success: true,
      accessToken: LIVE_ACCESS_TOKEN,
    } as never);
  });

  it("truncates stored content on a UTF-8 byte boundary, not a code-unit count", async () => {
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockResolvedValue(MULTIBYTE_DOC as never);
    vi.mocked(contextDocumentService.createWithContent).mockResolvedValue(
      Result.ok({ artifactId: "artifact-new" })
    );

    const { status } = await postGdriveImport();

    expect(status).toBe(200);
    const createArgs = vi.mocked(contextDocumentService.createWithContent).mock
      .calls[0]?.[0];
    const content = createArgs?.content ?? "";
    expect(Buffer.byteLength(content, "utf8")).toBe(EXPECTED_CHARACTERS * 3);
    expect(Buffer.byteLength(content, "utf8")).toBeLessThanOrEqual(
      MAX_CONTENT_BYTES
    );

    expect(content).toBe(MULTIBYTE_DOC.slice(0, EXPECTED_CHARACTERS));
  });

  it("names the byte cap in structured meta rather than only in the message", async () => {
    const logWarn = vi.spyOn(log, "warn").mockImplementation(() => {});
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(exportDocAsMarkdown).mockResolvedValue(MULTIBYTE_DOC as never);
    vi.mocked(contextDocumentService.createWithContent).mockResolvedValue(
      Result.ok({ artifactId: "artifact-new" })
    );

    await postGdriveImport();

    expect(logWarn).toHaveBeenCalledWith(
      "[gdrive-context] Truncated doc to 1MB",
      expect.objectContaining({
        docId: "doc-1",
        maxBytes: MAX_CONTENT_BYTES,
      })
    );
  });
});

describe("POST /documents/:id/context-attachments/gdrive — bounding concurrent work", () => {
  const MAX_DOC_IDS = 100;

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    vi.mocked(documentService.findById).mockResolvedValue({
      id: "artifact-1",
      projectId: "project-1",
    } as never);
    vi.mocked(googleService.getIntegration).mockResolvedValue({
      id: "integration-1",
    } as never);
    vi.mocked(ensureValidAccessToken).mockResolvedValue({
      success: true,
      accessToken: LIVE_ACCESS_TOKEN,
    } as never);
    vi.mocked(getDocName).mockResolvedValue("Quarterly Plan" as never);
    vi.mocked(contextDocumentService.createWithContent).mockResolvedValue(
      Result.ok({ artifactId: "artifact-new" })
    );
  });

  it("never lets more document imports run at once than the fan-out bound", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    vi.mocked(exportDocAsMarkdown).mockImplementation((async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);

      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
      return "# hello";
    }) as never);

    const docIds = Array.from(
      { length: MAX_DOC_IDS },
      (_unused, index) => `doc-${index}`
    );
    const { status } = await postGdriveImport(docIds);

    expect(status).toBe(200);

    expect(peakInFlight).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);

    expect(peakInFlight).toBe(DB_FANOUT_MAX_CONCURRENCY);
    expect(contextDocumentService.createWithContent).toHaveBeenCalledTimes(
      MAX_DOC_IDS
    );
  });
});
