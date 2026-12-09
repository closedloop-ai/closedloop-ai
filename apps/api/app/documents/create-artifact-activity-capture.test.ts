import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { Priority } from "@repo/api/src/types/common";
import {
  type Document,
  DocumentStatus,
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

let mockAuthContext: AuthContext;
const mockCaptureArtifactCreation = vi.hoisted(() => vi.fn());
const mockCaptureCommittedArtifactCreate = vi.hoisted(() => vi.fn());
const mockCreate = vi.hoisted(() => vi.fn());
const mockCreateWithInlineImages = vi.hoisted(() => vi.fn());

vi.mock("@/lib/artifact-activity-capture", () => ({
  captureArtifactCreation: mockCaptureArtifactCreation,
}));

vi.mock("./create-document-analytics", () => ({
  captureCommittedArtifactCreate: mockCaptureCommittedArtifactCreate,
}));

vi.mock("@/lib/operation-receipts/operation-receipt-writer", () => ({
  recordOperationReceipt: vi.fn(async () => null),
  recordRejectedOperationReceipt: vi.fn(),
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: {
    create: mockCreate,
    createWithInlineImages: mockCreateWithInlineImages,
  },
}));

vi.mock("@/app/documents/document-list-service", () => ({
  documentListService: { findPageWithCustomFields: vi.fn() },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: never, _options?: { requiredScopes?: ApiKeyScope[] }) =>
    (request: Request) =>
      (handler as never as (...args: unknown[]) => unknown)(
        mockAuthContext,
        request
      ),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveArtifactIdentifier: vi.fn(async (id: string) => id),
  resolveProjectId: vi.fn(async (id: string) => id),
}));

import { POST } from "./route";

const CREATED: Document = {
  approver: null,
  approverId: null,
  assignee: null,
  assigneeId: null,
  createdAt: new Date("2026-07-20T12:00:00.000Z"),
  createdBy: null,
  createdById: "test-user-id",
  fileName: null,
  id: "doc-1",
  latestVersion: 1,
  organizationId: "test-org-id",
  priority: Priority.Medium,
  projectId: "PRO-44",
  repositorySnapshot: {
    createdAt: "2026-07-20T12:00:00.000Z",
    repositories: [],
    source: SnapshotSource.None,
  },
  slug: "FEA-3539",
  sortOrder: null,
  status: IssueStatus.Backlog,
  templateForType: null,
  title: "Created document",
  type: DocumentType.Feature,
  updatedAt: new Date("2026-07-20T12:00:00.000Z"),
};

const CREATED_DOC: Document = {
  ...CREATED,
  id: "doc-2",
  slug: "DOC-2",
  status: DocumentStatus.Draft,
  type: DocumentType.Doc,
};

const INLINE_IMAGE = {
  altText: "Diagram",
  dataBase64: "aW1hZ2U=",
  filename: "diagram.png",
  mimeType: "image/png",
  placeholder: "[[diagram]]",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  mockCreate.mockImplementation(async (..._args: unknown[]) => {
    await runRecordCreated(_args[3]);
    return CREATED;
  });
  mockCreateWithInlineImages.mockImplementation(async (..._args: unknown[]) => {
    await runRecordCreated(_args[4]);
    return Result.ok({
      document: CREATED,
      inlineImages: [],
      versionContent: "Content",
    });
  });
});

describe("POST /documents artifact activity capture", () => {
  it("captures the creation on the content-only path", async () => {
    const response = await postDocuments(createRequestBody());

    expect(response.status).toBe(200);
    expect(mockCreateWithInlineImages).not.toHaveBeenCalled();
    expect(mockCaptureArtifactCreation).toHaveBeenCalledWith(
      expectedCreationCapture()
    );
    expect(mockCaptureCommittedArtifactCreate).toHaveBeenCalledExactlyOnceWith(
      CREATED,
      mockAuthContext.user.id,
      mockAuthContext.authMethod
    );
  });

  it("captures the creation on the inline-image path", async () => {
    const response = await postDocuments(
      createRequestBody({
        content: "Content [[diagram]]",
        inlineImages: [INLINE_IMAGE],
      })
    );

    expect(response.status).toBe(200);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockCaptureArtifactCreation).toHaveBeenCalledWith(
      expectedCreationCapture()
    );
    expect(mockCaptureCommittedArtifactCreate).toHaveBeenCalledExactlyOnceWith(
      CREATED,
      mockAuthContext.user.id,
      mockAuthContext.authMethod
    );
  });

  it("AC-1 captures a committed Document as its canonical Document subtype", async () => {
    mockCreate.mockImplementation(async (...args: unknown[]) => {
      await runRecordCreated(args[3], CREATED_DOC);
      return CREATED_DOC;
    });

    const response = await postDocuments(
      createRequestBody({ type: DocumentType.Doc })
    );

    expect(response.status).toBe(200);
    expect(mockCaptureArtifactCreation).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: CREATED_DOC.id })
    );
    expect(mockCaptureCommittedArtifactCreate).toHaveBeenCalledExactlyOnceWith(
      CREATED_DOC,
      mockAuthContext.user.id,
      mockAuthContext.authMethod
    );
  });

  it("forwards the caller's auth method so an agent write is attributed as one", async () => {
    mockAuthContext = createTestAuthContext({
      apiKeyScopes: ["write"],
      authMethod: "api_key",
    });

    const response = await postDocuments(createRequestBody());

    expect(response.status).toBe(200);
    expect(mockCaptureArtifactCreation).toHaveBeenCalledWith(
      expectedCreationCapture()
    );
    expect(mockCaptureCommittedArtifactCreate).toHaveBeenCalledExactlyOnceWith(
      CREATED,
      mockAuthContext.user.id,
      mockAuthContext.authMethod
    );
  });

  it("captures nothing when no artifact was created", async () => {
    mockCreate.mockResolvedValue(null);

    const response = await postDocuments(createRequestBody());

    expect(response.status).toBe(400);
    expect(mockCaptureArtifactCreation).not.toHaveBeenCalled();
    expect(mockCaptureCommittedArtifactCreate).not.toHaveBeenCalled();
  });
});

function createRequestBody(overrides: Record<string, unknown> = {}) {
  return {
    content: "Plain content",
    projectId: "PRO-44",
    title: "Created document",
    type: DocumentType.Feature,
    ...overrides,
  };
}

function postDocuments(body: Record<string, unknown>) {
  return POST(
    createMockRequest({
      body,
      method: "POST",
      url: "http://localhost:3002/documents",
    }) as never,
    { params: Promise.resolve({}) } as never
  );
}

function runRecordCreated(
  recordCreated: unknown,
  created: Document = CREATED
): Promise<void> | undefined {
  return (
    recordCreated as
      | ((tx: unknown, created: unknown) => Promise<void>)
      | undefined
  )?.(CREATE_TX, created);
}

const CREATE_TX = { __brand: "create-tx" };

function expectedCreationCapture() {
  return {
    tx: CREATE_TX,
    organizationId: mockAuthContext.user.organizationId,
    artifactId: CREATED.id,
    actor: {
      userId: mockAuthContext.user.id,
      authMethod: mockAuthContext.authMethod,
    },
    after: { status: CREATED.status, title: CREATED.title },
  };
}
