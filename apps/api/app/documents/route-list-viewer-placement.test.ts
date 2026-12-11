import { ApiKeyScope } from "@repo/api/src/types/api-key";
import { Result } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  documentsRouteMocks,
  documentsRouteModuleMocks,
  setDocumentsRouteAuthProvider,
} from "@/__tests__/support/documents/documents-route.test-mocks";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";

const placement = vi.hoisted(() => ({
  apiKeyLookup: vi.fn(),
  desktopSessionLookup: vi.fn(),
  keysetRead: vi.fn(),
}));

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
vi.mock("@/app/documents/document-list-keyset", () => ({
  readDocumentListKeyset: placement.keysetRead,
}));
vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: (run: (db: unknown) => unknown) =>
    run({
      apiKey: { findFirst: placement.apiKeyLookup },
      desktopSession: { findFirst: placement.desktopSessionLookup },
    }),
}));

import { GET } from "./route";

const PAGE_SIZE = 25;
const rows = Array.from({ length: PAGE_SIZE }, (_unused, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
}));

const ListedRowSchema = z.object({
  id: z.string().optional(),
  viewerCanPlace: z.boolean().optional(),
});
const ListResponseSchema = z.object({
  data: z.union([
    z.array(ListedRowSchema),
    z.object({ items: z.array(ListedRowSchema) }),
  ]),
});
type ListedRow = z.infer<typeof ListedRowSchema>;

function answers(listed: ListedRow[] | number) {
  return typeof listed === "number"
    ? listed
    : listed.map((row) => [row.id, row.viewerCanPlace]);
}

function answered(viewerCanPlace: boolean) {
  return rows.map((row) => [row.id, viewerCanPlace]);
}

async function listRows(url: string): Promise<ListedRow[] | number> {
  const response = await GET(new NextRequest(url), createMockRouteContext({}));
  if (response.status !== 200) {
    return response.status;
  }
  const body = ListResponseSchema.parse(await response.json());
  return Array.isArray(body.data) ? body.data : body.data.items;
}

describe("GET /documents stamps the viewer's placement permission on its rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    documentsRouteMocks.findArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: rows,
        continuation: {
          total: PAGE_SIZE,
          offset: 0,
          pageCount: PAGE_SIZE,
          hasMore: false,
        },
      })
    );
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({
        hasMore: false,
        items: rows,
        limit: PAGE_SIZE,
        offset: 0,
        total: PAGE_SIZE,
      })
    );
  });

  it.each([
    ["the bare-array arm", "http://localhost:3002/documents?limit=25"],
    [
      "the paged arm",
      "http://localhost:3002/documents?limit=25&includeTotal=true",
    ],
  ])(
    "%s: a browser session is told yes on every row with no credential lookup",
    async (_arm, url) => {
      setDocumentsRouteAuthProvider(() => createTestAuthContext());

      const listed = await listRows(url);

      expect(answers(listed)).toEqual(answered(true));
      expect(placement.apiKeyLookup).not.toHaveBeenCalled();
      expect(placement.desktopSessionLookup).not.toHaveBeenCalled();
    }
  );

  it("the keyset arm: a row page is stamped from one lookup, and a groups page asks nothing", async () => {
    placement.desktopSessionLookup.mockResolvedValue({ id: "session" });
    setDocumentsRouteAuthProvider(() => ({
      ...createTestAuthContext(),
      authMethod: "desktop_session",
      desktopSessionId: "desktop-session-1",
    }));
    const pageInfo = { pageMode: "keyset" };
    placement.keysetRead.mockResolvedValueOnce({
      ok: true,
      body: { items: rows, hasMore: false, pageInfo },
    });

    expect(
      answers(
        await listRows(
          "http://localhost:3002/documents?pageMode=keyset&limit=25"
        )
      )
    ).toEqual(answered(true));
    expect(placement.desktopSessionLookup).toHaveBeenCalledTimes(1);

    placement.keysetRead.mockResolvedValueOnce({
      ok: true,
      body: { groups: [], total: 0, pageInfo },
    });
    await GET(
      new NextRequest(
        "http://localhost:3002/documents?pageMode=keyset&limit=25"
      ),
      createMockRouteContext({})
    );
    expect(placement.desktopSessionLookup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a live Desktop session", { id: "session" }, true],
    ["an expired or revoked Desktop session", null, false],
  ])(
    "%s: one credential lookup for a 25-row page, and every row carries its answer",
    async (_label, found, expected) => {
      placement.desktopSessionLookup.mockResolvedValue(found);
      setDocumentsRouteAuthProvider(() => ({
        ...createTestAuthContext(),
        authMethod: "desktop_session",
        desktopSessionId: "desktop-session-1",
      }));

      const listed = await listRows("http://localhost:3002/documents?limit=25");

      expect(answers(listed)).toEqual(answered(expected));
      expect(placement.desktopSessionLookup).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ["an API key with the write scope", { id: "key" }, true],
    ["an API key without the write scope", null, false],
  ])(
    "%s: every row carries its answer from one lookup",
    async (_label, found, expected) => {
      placement.apiKeyLookup.mockResolvedValue(found);
      setDocumentsRouteAuthProvider(() => ({
        ...createTestAuthContext(),
        authMethod: "api_key",
        apiKeyId: "api-key-1",
        apiKeyScopes: [ApiKeyScope.Read],
      }));

      const listed = await listRows(
        "http://localhost:3002/documents?limit=25&includeTotal=true"
      );

      expect(answers(listed)).toEqual(answered(expected));
      expect(placement.apiKeyLookup).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ["the bare-array arm", "http://localhost:3002/documents?limit=25"],
    [
      "the paged arm",
      "http://localhost:3002/documents?limit=25&includeTotal=true",
    ],
  ])(
    "%s: a failed credential lookup still serves the rows, without an answer on any",
    async (_arm, url) => {
      placement.desktopSessionLookup.mockRejectedValue(
        new Error("lookup timed out")
      );
      setDocumentsRouteAuthProvider(() => ({
        ...createTestAuthContext(),
        authMethod: "desktop_session",
        desktopSessionId: "desktop-session-1",
      }));

      const listed = await listRows(url);

      expect(listed).toHaveLength(PAGE_SIZE);
      for (const row of servedRows(listed)) {
        expect("viewerCanPlace" in row).toBe(false);
      }
      expect(placement.desktopSessionLookup).toHaveBeenCalledTimes(1);
    }
  );

  it("the keyset arm: a failed credential lookup still serves the page, without an answer on any row", async () => {
    placement.desktopSessionLookup.mockRejectedValue(
      new Error("lookup timed out")
    );
    setDocumentsRouteAuthProvider(() => ({
      ...createTestAuthContext(),
      authMethod: "desktop_session",
      desktopSessionId: "desktop-session-1",
    }));
    placement.keysetRead.mockResolvedValueOnce({
      ok: true,
      body: { items: rows, hasMore: false, pageInfo: { pageMode: "keyset" } },
    });

    const listed = await listRows(
      "http://localhost:3002/documents?pageMode=keyset&limit=25"
    );

    expect(listed).toHaveLength(PAGE_SIZE);
    for (const row of servedRows(listed)) {
      expect("viewerCanPlace" in row).toBe(false);
    }
  });

  it("an empty list asks no credential lookup", async () => {
    documentsRouteMocks.findArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [],
        continuation: { total: 0, offset: 0, pageCount: 0, hasMore: false },
      })
    );
    setDocumentsRouteAuthProvider(() => ({
      ...createTestAuthContext(),
      authMethod: "desktop_session",
      desktopSessionId: "desktop-session-1",
    }));

    expect(await listRows("http://localhost:3002/documents?limit=25")).toEqual(
      []
    );
    expect(placement.desktopSessionLookup).not.toHaveBeenCalled();
  });
});

function servedRows(listed: ListedRow[] | number): ListedRow[] {
  if (typeof listed === "number") {
    throw new Error(`the route refused the list with ${listed}`);
  }
  return listed;
}
