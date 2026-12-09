import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { Priority } from "@repo/api/src/types/common";
import {
  type Document,
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createTestAuthContext,
} from "../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;
const mockCreate = vi.hoisted(() => vi.fn());
const mockCreateWithInlineImages = vi.hoisted(() => vi.fn());
const mockRecordRequestArtifact = vi.hoisted(() => vi.fn());

vi.mock("@/lib/artifact-activity-capture", () => ({
  captureArtifactCreation: vi.fn(),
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

vi.mock(
  "@/lib/observability/request-span-attribution",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    recordRequestArtifact: mockRecordRequestArtifact,
  })
);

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

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  mockCreate.mockResolvedValue(CREATED);
  mockCreateWithInlineImages.mockResolvedValue(
    Result.ok({
      document: CREATED,
      inlineImages: [],
      versionContent: "Content",
    })
  );
});

describe("POST /documents artifact span attribution", () => {
  it("stamps the created artifact's subtype and status on the content-only path", async () => {
    const response = await postDocuments(createRequestBody());

    expect(response.status).toBe(200);
    expect(mockCreateWithInlineImages).not.toHaveBeenCalled();
    expect(mockRecordRequestArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        type: DocumentType.Feature,
        status: IssueStatus.Backlog,
      })
    );
  });

  it("stamps the created artifact's subtype and status on the inline-image path", async () => {
    const response = await postDocuments(
      createRequestBody({
        content: "Content [[diagram]]",
        inlineImages: [
          {
            altText: "Diagram",
            dataBase64: "aW1hZ2U=",
            filename: "diagram.png",
            mimeType: "image/png",
            placeholder: "[[diagram]]",
          },
        ],
      })
    );

    expect(response.status).toBe(200);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockRecordRequestArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        type: DocumentType.Feature,
        status: IssueStatus.Backlog,
      })
    );
  });

  it("stamps nothing when no artifact was created", async () => {
    mockCreate.mockResolvedValue(null);

    const response = await postDocuments(createRequestBody());

    expect(response.status).toBe(400);
    expect(mockRecordRequestArtifact).not.toHaveBeenCalled();
  });
});
