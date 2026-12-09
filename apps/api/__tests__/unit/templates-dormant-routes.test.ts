import { DocumentType } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const authContext = { user: { id: "user-1", organizationId: "org-1" } };

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context: { params: Promise<unknown> }) =>
      handler(authContext, request, context.params),
}));

vi.mock("@/app/templates/service", () => ({
  documentTemplatesService: {
    ensureDefaultTemplates: vi.fn(),
    findOrgTemplate: vi.fn(),
  },
}));

vi.mock("@/app/documents/document-service", () => ({
  documentService: { findAll: vi.fn() },
}));

vi.mock("@repo/database", () => ({ withDb: vi.fn() }));

import { withDb } from "@repo/database";
import { documentService } from "@/app/documents/document-service";
import { GET as getTemplate } from "@/app/templates/[type]/route";
import { GET as listTemplates } from "@/app/templates/route";
import { POST as seedTemplates } from "@/app/templates/seed/route";
import { documentTemplatesService } from "@/app/templates/service";
import {
  createMockRequest,
  createMockRouteContext,
} from "../utils/auth-helpers";

const NOT_FOUND_BODY = { success: false, error: "Template not found" };

function readOrWrittenCalls() {
  return [
    ...vi.mocked(documentTemplatesService.ensureDefaultTemplates).mock.calls,
    ...vi.mocked(documentTemplatesService.findOrgTemplate).mock.calls,
    ...vi.mocked(documentService.findAll).mock.calls,
    ...vi.mocked(withDb).mock.calls,
  ];
}

describe("ISS-13114 dormant /templates routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("T-1 GET /templates answers 404 and reads no rows", async () => {
    const response = await listTemplates(
      createMockRequest(),
      createMockRouteContext({})
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND_BODY);
    expect(readOrWrittenCalls()).toEqual([]);
  });

  it("T-2 GET /templates/[type] answers 404 without seeding for a valid type", async () => {
    const response = await getTemplate(
      createMockRequest(),
      createMockRouteContext({ type: DocumentType.Prd })
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND_BODY);
    expect(readOrWrittenCalls()).toEqual([]);
  });

  it("T-2 GET /templates/[type] answers the same 404 for an unknown type", async () => {
    const response = await getTemplate(
      createMockRequest(),
      createMockRouteContext({ type: "NOT_A_TYPE" })
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND_BODY);
    expect(readOrWrittenCalls()).toEqual([]);
  });

  it("T-3 POST /templates/seed answers 404 and does not seed", async () => {
    const response = await seedTemplates(
      createMockRequest({ method: "POST" }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(NOT_FOUND_BODY);
    expect(readOrWrittenCalls()).toEqual([]);
  });
});
