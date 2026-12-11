import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authContext: {
    clerkOrgId: "clerk-org-1",
    clerkUserId: "clerk-user-1",
    user: { id: "user-1", organizationId: "org-1" },
    authMethod: "session" as const,
  },
  getValuesForEntity: vi.fn(),
  resolveDocumentId: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(mocks.authContext, request, context.params),
}));

vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: {
    getValuesForEntity: mocks.getValuesForEntity,
  },
}));

vi.mock("@/lib/identifier-utils", () => ({
  resolveDocumentId: mocks.resolveDocumentId,
}));

import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
// biome-ignore lint/performance/noNamespaceImport: the test asserts the route's full export set.
import * as route from "./route";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_SLUG = "PRD-799";
const VALUE = {
  id: "cfv-1",
  fieldId: "22222222-2222-4222-8222-222222222222",
  value: "Fixture value",
};

function getValues(id: string) {
  return route.GET(
    new NextRequest(`http://localhost/documents/${id}/custom-field-values`),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getValuesForEntity.mockResolvedValue([VALUE]);
  mocks.resolveDocumentId.mockResolvedValue(DOCUMENT_ID);
});

describe("GET /documents/:id/custom-field-values", () => {
  it("reads the values of the document a slug names, as DOCUMENT in the caller's organization", async () => {
    const response = await getValues(DOCUMENT_SLUG);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: [VALUE] });
    expect(mocks.resolveDocumentId).toHaveBeenCalledWith(
      DOCUMENT_SLUG,
      "org-1"
    );
    expect(mocks.getValuesForEntity).toHaveBeenCalledWith(
      CustomFieldEntityType.Document,
      DOCUMENT_ID,
      "org-1"
    );
  });

  it("returns 404 and reads no values when the id names no document in the organization", async () => {
    mocks.resolveDocumentId.mockResolvedValue(null);

    const response = await getValues(DOCUMENT_ID);

    expect(response.status).toBe(404);
    expect(mocks.getValuesForEntity).not.toHaveBeenCalled();
  });

  it("exports no PUT or DELETE, leaving PUT /documents/:id the one value writer", () => {
    expect(Object.keys(route).sort()).toEqual(["GET"]);
  });
});
