import { DocumentType } from "@repo/api/src/types/document";
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";

const mocks = vi.hoisted(() => ({
  resolveDocumentId: vi.fn(),
  findById: vi.fn(),
  remove: vi.fn(),
  updateDocument: vi.fn(),
  createNewVersion: vi.fn(),
  isFrozen: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context: { params: Promise<unknown> }) =>
      handler(createTestAuthContext(), request, context.params, {}),
}));

vi.mock(
  "@/lib/operation-receipts/operation-receipt-recorder",
  async (orig) => ({
    ...(await orig<
      typeof import("@/lib/operation-receipts/operation-receipt-recorder")
    >()),
    withOperationReceipts:
      (_kind: unknown, handler: (...args: unknown[]) => unknown) =>
      (ctx: unknown, request: unknown, params: unknown) =>
        handler(ctx, request, params, {
          whenRecording: () => undefined,
          record: vi.fn(),
          receipt: undefined,
        }),
  })
);

vi.mock("@/app/documents/document-frozen-template-service", () => ({
  documentFrozenTemplateService: { isFrozenTemplateTarget: mocks.isFrozen },
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveDocumentId: mocks.resolveDocumentId,
}));

vi.mock("@/app/documents/document-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/documents/document-service")>();
  return {
    ...actual,
    documentService: {
      ...actual.documentService,
      findById: mocks.findById,
      delete: mocks.remove,
    },
  };
});

vi.mock("@/app/documents/document-status-mutation-service", async (orig) => {
  const actual =
    await orig<
      typeof import("@/app/documents/document-status-mutation-service")
    >();
  return {
    ...actual,
    documentStatusMutationService: {
      ...actual.documentStatusMutationService,
      updateDocument: mocks.updateDocument,
    },
  };
});

vi.mock("@/app/documents/document-version-service", async (orig) => {
  const actual =
    await orig<typeof import("@/app/documents/document-version-service")>();
  return {
    ...actual,
    documentVersionService: {
      ...actual.documentVersionService,
      createNewVersion: mocks.createNewVersion,
    },
  };
});

vi.setConfig({ testTimeout: 60_000 });

type Handler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> }
) => Promise<Response>;
type RouteModule = Partial<Record<"PUT" | "POST" | "DELETE", Handler>>;

const ID = "11111111-1111-4111-8111-111111111111";

async function answer(
  route: RouteModule,
  method: "PUT" | "POST" | "DELETE",
  body: unknown
) {
  const handler = route[method];
  if (!handler) {
    throw new Error(`${method} is not exported by the route`);
  }
  const response = await handler(
    createMockRequest({ method, body }),
    createMockRouteContext({ id: ID })
  );
  return { status: response.status, body: await response.json() };
}

describe("ISS-13114 template targets answer as a missing id", () => {
  beforeEach(() => {
    mocks.isFrozen.mockResolvedValue(true);
    mocks.findById.mockResolvedValue({ id: ID, type: DocumentType.Template });
    mocks.remove.mockResolvedValue({ refusedFrozenTemplate: true });
    mocks.createNewVersion.mockResolvedValue(null);
  });

  it.each([
    ["a valid body", { title: "New title" }],
    ["an invalid body", { title: 42 }],
    ["an unknown projectId", { projectId: "PRO-does-not-exist" }],
  ])(
    "PUT /documents/[id] answers a template with %s as it answers a missing id, and writes nothing",
    async (_label, body) => {
      const route: RouteModule = await import("../[id]/route");
      mocks.resolveDocumentId.mockResolvedValue(null);
      const missing = await answer(route, "PUT", body);
      mocks.resolveDocumentId.mockResolvedValue(ID);

      const template = await answer(route, "PUT", body);

      expect(missing.status).toBe(404);
      expect(template).toEqual(missing);
      expect(mocks.updateDocument).not.toHaveBeenCalled();
    }
  );

  it("DELETE /documents/[id] answers a template with the missing-id response", async () => {
    const route: RouteModule = await import("../[id]/route");
    mocks.resolveDocumentId.mockResolvedValue(null);
    const missing = await answer(route, "DELETE", undefined);
    mocks.resolveDocumentId.mockResolvedValue(ID);

    const template = await answer(route, "DELETE", undefined);

    expect(missing.status).toBe(404);
    expect(template).toEqual(missing);
    expect(mocks.remove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a valid body", { content: "edited body" }],
    ["an invalid body", { content: 42 }],
    [
      "inline images whose placeholders are missing from the content",
      {
        content: "no placeholder here",
        inlineImages: [
          {
            placeholder: "[[img]]",
            filename: "one.png",
            mimeType: "image/png",
            dataBase64: "Zmlyc3Q=",
          },
        ],
      },
    ],
  ])(
    "POST /documents/[id]/versions answers a template with %s as it answers a missing id",
    async (_label, body) => {
      const route: RouteModule = await import("../[id]/versions/route");
      mocks.resolveDocumentId.mockResolvedValue(null);
      const missing = await answer(route, "POST", body);
      mocks.resolveDocumentId.mockResolvedValue(ID);

      const template = await answer(route, "POST", body);

      expect(missing.status).toBe(404);
      expect(template).toEqual(missing);
      expect(mocks.createNewVersion).not.toHaveBeenCalled();
    }
  );
});
