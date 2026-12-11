import {
  CustomFieldQueryRejection,
  CustomFieldSortDirection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  DOCUMENT_LIST_MAX_OFFSET,
  DocumentType,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "../../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;
const mockFindPageWithCustomFields = vi.hoisted(() => vi.fn());
const mockFindArrayWithContinuation = vi.hoisted(() => vi.fn());

vi.mock("@/lib/artifact-activity-capture", () => ({
  captureArtifactCreation: vi.fn(),
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: {
    create: vi.fn(),
    createWithInlineImages: vi.fn(),
  },
}));

vi.mock("@/app/documents/document-list-service", () => ({
  documentListService: {
    findPageWithCustomFields: mockFindPageWithCustomFields,
    findArrayWithContinuation: mockFindArrayWithContinuation,
  },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (context: AuthContext, request: Request) => unknown) =>
    (request: Request) =>
      handler(mockAuthContext, request),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveArtifactIdentifier: vi.fn(async (id: string) => id),
  resolveProjectId: vi.fn(async (id: string) => id),
}));

import { GET } from "../route";

const CUSTOM_FIELD_ID = "44444444-4444-4444-8444-444444444444";

describe("GET /documents continuation headers (ISS-6941)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
  });

  it("states the bound it applied when the caller paged", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [{ id: "doc-1" }],
        continuation: {
          total: 1101,
          offset: 500,
          pageCount: 500,
          hasMore: true,
        },
      })
    );

    const response = await getDocuments(
      "http://localhost:3002/documents?limit=500&offset=500"
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(response.headers.get("x-document-list-total")).toBe("1101");
    expect(response.headers.get("x-document-list-has-more")).toBe("true");
    expect(response.headers.get("x-document-list-next-offset")).toBe("1000");
  });

  it("withholds a next offset once there is nothing beyond the page", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [],
        continuation: { total: 12, offset: 12, pageCount: 0, hasMore: false },
      })
    );

    const response = await getDocuments(
      "http://localhost:3002/documents?limit=50&offset=12"
    );

    expect(response.headers.get("x-document-list-has-more")).toBe("false");
    expect(response.headers.get("x-document-list-next-offset")).toBeNull();
  });

  it("offers the next offset past DOCUMENT_LIST_MAX_OFFSET, which the endpoint now serves (ISS-11161)", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [{ id: "doc-1" }],
        continuation: {
          total: 20_000,
          offset: DOCUMENT_LIST_MAX_OFFSET - 40,
          pageCount: 50,
          hasMore: true,
        },
      })
    );

    const response = await getDocuments(
      `http://localhost:3002/documents?limit=50&offset=${DOCUMENT_LIST_MAX_OFFSET - 40}`
    );

    expect(response.headers.get("x-document-list-has-more")).toBe("true");
    expect(response.headers.get("x-document-list-total")).toBe("20000");
    expect(response.headers.get("x-document-list-next-offset")).toBe(
      String(DOCUMENT_LIST_MAX_OFFSET + 10)
    );
  });

  it("says an unbounded read was everything", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [{ id: "a" }, { id: "b" }],
        continuation: { total: 2, offset: 0, pageCount: 2, hasMore: false },
      })
    );

    const response = await getDocuments("http://localhost:3002/documents");

    expect(response.headers.get("x-document-list-total")).toBe("2");
    expect(response.headers.get("x-document-list-has-more")).toBe("false");
  });

  it("states the continuation on a custom-field-sorted read too", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [{ id: "doc-1" }],
        continuation: { total: 94, offset: 0, pageCount: 50, hasMore: true },
      })
    );

    const response = await getDocuments(
      `http://localhost:3002/documents?limit=50&customFieldSortId=${CUSTOM_FIELD_ID}&customFieldSortDir=asc`
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mockFindArrayWithContinuation).toHaveBeenCalledWith(
      expect.objectContaining({
        customFieldSort: {
          fieldId: CUSTOM_FIELD_ID,
          direction: CustomFieldSortDirection.Asc,
        },
      })
    );
    expect(Array.isArray(body.data)).toBe(true);
    expect(response.headers.get("x-document-list-total")).toBe("94");
    expect(response.headers.get("x-document-list-has-more")).toBe("true");
    expect(response.headers.get("x-document-list-next-offset")).toBe("50");
  });

  it("answers a refused custom-field dimension with a 400 naming the rejection", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.err(CustomFieldQueryRejection.NotSortable)
    );

    const response = await getDocuments(
      `http://localhost:3002/documents?customFieldSortId=${CUSTOM_FIELD_ID}`
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(JSON.stringify(body)).toContain(
      CustomFieldQueryRejection.NotSortable
    );
  });

  it("leaves the envelope arm's body to speak for itself", async () => {
    mockFindPageWithCustomFields.mockResolvedValue(
      Result.ok({
        items: [],
        total: 7,
        limit: 50,
        offset: 0,
        hasMore: false,
      })
    );

    const response = await getDocuments(
      "http://localhost:3002/documents?limit=50&includeTotal=true"
    );
    const body = await response.json();

    expect(body.data.total).toBe(7);
    expect(response.headers.get("x-document-list-total")).toBeNull();
    expect(response.headers.get("x-document-list-has-more")).toBeNull();
  });

  it("forwards the org-level project-less DOC filter on this arm", async () => {
    mockFindArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [],
        continuation: { total: 0, offset: 0, pageCount: 0, hasMore: false },
      })
    );

    await getDocuments(
      "http://localhost:3002/documents?type=DOC&unassignedProject=true"
    );

    expect(mockFindArrayWithContinuation).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: mockAuthContext.user.organizationId,
        type: DocumentType.Doc,
        unassignedProject: true,
      })
    );
  });
});

function getDocuments(url: string) {
  return GET(
    new NextRequest(url, { method: "GET" }),
    createMockRouteContext({})
  );
}
