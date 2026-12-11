import { DocumentStatus } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFindUnique,
  mockUpdate,
  mockFindById,
  mockCreate,
  mockListDocsInFolder,
  mockExportDocAsMarkdown,
  mockRefreshAccessToken,
  mockResolveEncryptedIntegrationToken,
} = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
  mockUpdate: vi.fn(),
  mockFindById: vi.fn(),
  mockCreate: vi.fn(),
  mockListDocsInFolder: vi.fn(),
  mockExportDocAsMarkdown: vi.fn(),
  mockRefreshAccessToken: vi.fn(),
  mockResolveEncryptedIntegrationToken: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) =>
    fn({
      googleIntegration: { findUnique: mockFindUnique, update: mockUpdate },
    }),
}));

vi.mock("@repo/google", () => ({
  exchangeCodeForTokens: vi.fn(),
  exportDocAsMarkdown: mockExportDocAsMarkdown,
  getUserInfo: vi.fn(),
  listDocsInFolder: mockListDocsInFolder,
  refreshAccessToken: mockRefreshAccessToken,
  revokeToken: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: { create: mockCreate },
}));

vi.mock("@/app/projects/service", () => ({
  projectsService: { findById: mockFindById },
}));

vi.mock("@/lib/integration-encryption", () => ({
  encryptTokenPair: vi.fn(),
  resolveEncryptedIntegrationToken: mockResolveEncryptedIntegrationToken,
}));

import { log } from "@repo/observability/log";
import { redactLogValue } from "@repo/observability/redact";
import {
  googleService,
  MAX_CONTENT_BYTES,
} from "@/app/integrations/google/service";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";

const ORGANIZATION_ID = "org-1";
const USER_ID = "user-1";
const PROJECT_ID = "project-1";
const FOLDER_ID = "folder-1";
const GOOGLE_ACCESS_TOKEN = "ya29.a0AfH6SMBx7Qm-3lKd_9Zt";

function run() {
  return googleService.importDocsFromFolder(
    FOLDER_ID,
    PROJECT_ID,
    ORGANIZATION_ID,
    USER_ID
  );
}

function makeDocs(count: number) {
  return Array.from({ length: count }, (_unused, index) => ({
    id: `doc-${index}`,
    name: `Doc ${index}`,
    mimeType: "application/vnd.google-apps.document",
  }));
}

function happyPath() {
  mockFindUnique.mockResolvedValue({
    organizationId: ORGANIZATION_ID,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  mockResolveEncryptedIntegrationToken.mockResolvedValue("access-token-1");
  mockFindById.mockResolvedValue({ id: PROJECT_ID });
  mockListDocsInFolder.mockResolvedValue(makeDocs(2));
  mockExportDocAsMarkdown.mockResolvedValue("# hello");
  mockCreate.mockImplementation((_org, _user, input) =>
    Promise.resolve({
      id: `artifact-${input.title}`,
      slug: `slug-${input.title}`,
      title: input.title,
    })
  );
}

describe("importDocsFromFolder — preconditions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
  });

  it("refuses when the organization has no Google integration", async () => {
    mockFindUnique.mockResolvedValue(null);

    const result = await run();

    expect(result).toEqual({
      success: false,
      error: "Google Drive is not connected. Please connect in settings.",
    });
    expect(mockListDocsInFolder).not.toHaveBeenCalled();
  });

  it("refuses when the project is not visible to the organization", async () => {
    mockFindById.mockResolvedValue(null);

    const result = await run();

    expect(result).toMatchObject({ success: false });
    expect(mockFindById).toHaveBeenCalledWith(PROJECT_ID, ORGANIZATION_ID);
    expect(mockListDocsInFolder).not.toHaveBeenCalled();
  });

  it("refuses when the access token cannot be resolved", async () => {
    mockResolveEncryptedIntegrationToken.mockResolvedValue(null);

    const result = await run();

    expect(result).toMatchObject({ success: false });
    expect(mockListDocsInFolder).not.toHaveBeenCalled();
  });
});

describe("importDocsFromFolder — classifying a folder-level failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
  });

  it.each([
    ["a 404", new Error("Request failed with 404"), "Folder not found"],
    [
      "a not-found message",
      new Error("File not found in Drive"),
      "Folder not found",
    ],
    [
      "a 403",
      new Error("Request failed with 403"),
      "Folder not accessible (permission denied)",
    ],
    [
      "a permission-denied message",
      new Error("Permission denied for folder"),
      "Folder not accessible (permission denied)",
    ],
  ])("maps %s to a specific message", async (_label, error, expected) => {
    mockListDocsInFolder.mockRejectedValue(error);

    const result = await run();

    expect(result).toEqual({ success: false, error: expected });
  });

  it("falls back to a generic message for an unrecognized failure", async () => {
    mockListDocsInFolder.mockRejectedValue(new Error("socket hang up"));

    const result = await run();

    expect(result).toEqual({
      success: false,
      error: "Failed to access Google Drive folder",
    });
  });
});

describe("importDocsFromFolder — counting what it actually imported", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
  });

  it("reports a true zero for an empty folder", async () => {
    mockListDocsInFolder.mockResolvedValue([]);

    const result = await run();

    expect(result).toEqual({
      success: true,
      importedCount: 0,
      totalDocsInFolder: 0,
      artifacts: [],
      failures: [],
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("truncates to the cap and keeps the pre-truncation population (defensive branch)", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(250));

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(100);
    expect(result.totalDocsInFolder).toBe(250);
    expect(mockCreate).toHaveBeenCalledTimes(100);
  });

  it("imports every document when the folder is exactly at the cap", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(100));

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(100);
    expect(result.totalDocsInFolder).toBe(100);
  });

  it("returns the created artifacts with their identifiers", async () => {
    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.artifacts).toEqual([
      { id: "artifact-Doc 0", slug: "slug-Doc 0", title: "Doc 0" },
      { id: "artifact-Doc 1", slug: "slug-Doc 1", title: "Doc 1" },
    ]);
  });

  it("substitutes an empty slug rather than dropping an artifact without one", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(1));
    mockCreate.mockResolvedValue({
      id: "artifact-1",
      slug: null,
      title: "Doc 0",
    });

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(1);
    expect(result.artifacts[0]?.slug).toBe("");
  });
});

describe("importDocsFromFolder — one document failing does not fail the batch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
  });

  it("keeps the successes and reports the failure alongside them", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(3));
    mockExportDocAsMarkdown.mockImplementation((docId: string) =>
      docId === "doc-1"
        ? Promise.reject(new Error("403 Permission denied"))
        : Promise.resolve("# hello")
    );

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(2);
    expect(result.totalDocsInFolder).toBe(3);
    expect(result.failures).toEqual([
      {
        docId: "doc-1",
        docTitle: "Doc 1",
        error: "Unable to access document (permission denied)",
      },
    ]);
  });

  it("records a failure when artifact creation returns null", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(1));
    mockCreate.mockResolvedValue(null);

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(0);
    expect(result.failures).toHaveLength(1);
  });

  it("counts a wholly failed batch as zero imported, not as an error result", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(2));
    mockExportDocAsMarkdown.mockRejectedValue(new Error("quotaExceeded"));

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(0);
    expect(result.failures).toHaveLength(2);
    expect(result.totalDocsInFolder).toBe(2);
  });
});

describe("importDocsFromFolder — bounding concurrent work", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
  });

  it("never lets more document imports run at once than the fan-out bound", async () => {
    mockListDocsInFolder.mockResolvedValue(makeDocs(100));

    let inFlight = 0;
    let peakInFlight = 0;
    mockExportDocAsMarkdown.mockImplementation(async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight--;
      return "# hello";
    });

    await run();

    expect(peakInFlight).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
    expect(peakInFlight).toBe(DB_FANOUT_MAX_CONCURRENCY);
    expect(mockCreate).toHaveBeenCalledTimes(100);
  });
});

describe("importDocsFromFolder — the per-document error sanitizer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
    mockListDocsInFolder.mockResolvedValue(makeDocs(1));
  });

  it.each([
    ["Permission denied", "Unable to access document (permission denied)"],
    [
      "Request failed with 403",
      "Unable to access document (permission denied)",
    ],
    ["File not found", "Document not found"],
    ["Request failed with 404", "Document not found"],
    [
      "exportSizeLimitExceeded",
      "Document exceeds Google Drive export limit (10MB)",
    ],
    [
      "Export is larger than 10MB",
      "Document exceeds Google Drive export limit (10MB)",
    ],
    ["quotaExceeded", "Google API quota exceeded, try again later"],
    ["hit the rate limit", "Google API quota exceeded, try again later"],
  ])("maps a %s failure to its user-facing message", async (raw, expected) => {
    mockExportDocAsMarkdown.mockRejectedValue(new Error(raw));

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.failures[0]?.error).toBe(expected);
  });

  it("falls back to a generic message rather than surfacing raw provider text", async () => {
    mockExportDocAsMarkdown.mockRejectedValue(
      new Error("Bearer ya29.SECRET-TOKEN rejected by googleapis")
    );

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.failures[0]?.error).toBe("Failed to import document");
    expect(result.failures[0]?.error).not.toContain("SECRET-TOKEN");
  });

  it("maps a recognized signature raised by artifact creation, not only by the export", async () => {
    mockCreate.mockRejectedValue(new Error("Request failed with 403"));

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.failures[0]?.error).toBe(
      "Unable to access document (permission denied)"
    );
  });

  it("does not leak internal persistence detail when artifact creation throws", async () => {
    mockCreate.mockRejectedValue(
      new Error(
        "PrismaClientKnownRequestError: Invalid `db.document.create()` invocation in /var/task/.next/server/chunks/9182.js"
      )
    );

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.failures[0]?.error).toBe("Failed to import document");
    expect(result.failures[0]?.error).not.toContain("Prisma");
    expect(result.failures[0]?.error).not.toContain("/var/task");
  });

  it("keeps a bare access token out of the server log, not only the client string", async () => {
    mockExportDocAsMarkdown.mockRejectedValue(
      new Error(`Invalid Credentials: ${GOOGLE_ACCESS_TOKEN}`)
    );

    await run();

    const loggedMeta = vi.mocked(log.error).mock.calls.at(-1)?.[1];
    const serialized = JSON.stringify(loggedMeta, (key, value) =>
      redactLogValue(key, value)
    );

    expect(serialized).not.toContain(GOOGLE_ACCESS_TOKEN);
    expect(serialized).toContain("[redacted]");
  });
});

describe("importDocsFromFolder — oversized documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    happyPath();
    mockListDocsInFolder.mockResolvedValue(makeDocs(1));
  });

  it("truncates a document past the cap instead of rejecting it", async () => {
    const oversized = "x".repeat(MAX_CONTENT_BYTES + 500);
    mockExportDocAsMarkdown.mockResolvedValue(oversized);

    const result = await run();

    if (!result.success) {
      throw new Error("expected the import to succeed");
    }
    expect(result.importedCount).toBe(1);
    expect(mockCreate.mock.calls[0]?.[2].content).toHaveLength(
      MAX_CONTENT_BYTES
    );
  });

  it("stores a document at exactly the limit unchanged", async () => {
    const exact = "x".repeat(MAX_CONTENT_BYTES);
    mockExportDocAsMarkdown.mockResolvedValue(exact);

    await run();

    expect(mockCreate.mock.calls[0]?.[2].content).toHaveLength(
      MAX_CONTENT_BYTES
    );
  });

  it("caps a CJK document by bytes, not by UTF-16 code units", async () => {
    const cjk = "漢".repeat(Math.ceil(MAX_CONTENT_BYTES / 3) * 2);
    mockExportDocAsMarkdown.mockResolvedValue(cjk);

    await run();

    const stored = mockCreate.mock.calls[0]?.[2].content as string;
    expect(Buffer.byteLength(cjk, "utf8")).toBeGreaterThan(MAX_CONTENT_BYTES);
    expect(Buffer.byteLength(stored, "utf8")).toBeLessThanOrEqual(
      MAX_CONTENT_BYTES
    );
    expect(stored.length).toBeLessThan(cjk.length);
  });

  it("never splits an astral character across the cut", async () => {
    const straddling = `${"a".repeat(MAX_CONTENT_BYTES - 1)}😀`;
    mockExportDocAsMarkdown.mockResolvedValue(straddling);

    await run();

    const stored = mockCreate.mock.calls[0]?.[2].content as string;
    expect(Buffer.from(stored, "utf8").toString("utf8")).toBe(stored);
    expect(Buffer.byteLength(stored, "utf8")).toBeLessThanOrEqual(
      MAX_CONTENT_BYTES
    );
  });

  it("creates each document as a draft PRD in the requested project", async () => {
    await run();

    expect(mockCreate).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      USER_ID,
      expect.objectContaining({
        projectId: PROJECT_ID,
        status: DocumentStatus.Draft,
        title: "Doc 0",
        fileName: "Doc 0.md",
      }),
      undefined
    );
  });
});
