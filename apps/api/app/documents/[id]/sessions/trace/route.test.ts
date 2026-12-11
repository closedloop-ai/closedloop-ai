import { BranchTraceCompletenessState } from "@repo/api/src/types/branch-trace";
import { BranchTracePageMode } from "@repo/api/src/types/branch-trace-paging";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveDocumentId: vi.fn(),
  readTracePage: vi.fn(),
  options: [] as unknown[],
}));
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options: unknown
  ) => {
    mocks.options.push(options);
    return (request: NextRequest, context: { params: unknown }) =>
      handler(
        {
          user: {
            id: "user-a",
            clerkId: "clerk-user-a",
            organizationId: "org-a",
          },
        },
        request,
        context.params
      );
  },
}));
vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/identifier-utils")>();
  return { ...actual, resolveDocumentId: mocks.resolveDocumentId };
});
vi.mock("@/app/documents/document-sessions-service", () => ({
  documentSessionsService: { readTracePage: mocks.readTracePage },
}));

import { GET } from "./route";

const documentId = "22222222-2222-7222-8222-222222222222";
const cursor = `v1:${"a".repeat(64)}:50`;
const complete = { state: BranchTraceCompletenessState.Complete };
const page = {
  items: [],
  sessions: [],
  qualifyingSessionCount: 0,
  completeness: complete,
  aggregateCompleteness: complete,
  nextCursor: `v1:${"a".repeat(64)}:100`,
};

describe("document Sessions trace page route", () => {
  beforeEach(() => {
    mocks.resolveDocumentId.mockResolvedValue(documentId);
    mocks.readTracePage.mockResolvedValue(page);
  });

  it("requires the read scope", () => {
    expect(mocks.options[0]).toEqual({ requiredScopes: ["read"] });
  });

  it("passes the cursor page through for a resolved document", async () => {
    const response = await call(
      "PLN-2171",
      `?pageMode=cursor&cursor=${cursor}`
    );
    expect(response.status).toBe(200);
    expect(mocks.resolveDocumentId).toHaveBeenCalledWith("PLN-2171", "org-a");
    expect(mocks.readTracePage).toHaveBeenCalledWith(
      "org-a",
      documentId,
      { pageMode: BranchTracePageMode.Cursor, cursor, limit: 50 },
      expect.any(AbortSignal)
    );
    expect(await response.json()).toEqual({ success: true, data: page });
  });

  it("refuses a malformed cursor, or no pageMode, before any lookup", async () => {
    for (const search of [
      "?pageMode=cursor&cursor=v1:not-a-version:5",
      `?cursor=${cursor}`,
      "?pageMode=cursor&limit=0",
    ]) {
      expect((await call("PLN-2171", search)).status).toBe(400);
    }
    expect(mocks.resolveDocumentId).not.toHaveBeenCalled();
    expect(mocks.readTracePage).not.toHaveBeenCalled();
  });

  it("maps an unknown document to 404", async () => {
    mocks.resolveDocumentId.mockResolvedValue(null);
    expect((await call("PLN-2171", "?pageMode=cursor")).status).toBe(404);
    expect(mocks.readTracePage).not.toHaveBeenCalled();
  });

  it("maps a document removed between resolution and read to 404", async () => {
    mocks.readTracePage.mockResolvedValue(null);
    expect((await call("PLN-2171", "?pageMode=cursor")).status).toBe(404);
  });
});

function call(id: string, search: string) {
  return GET(
    new NextRequest(
      `https://api.example.test/documents/${id}/sessions/trace${search}`
    ),
    { params: Promise.resolve({ id }) }
  );
}
