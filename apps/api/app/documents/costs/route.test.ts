import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { DOCUMENT_METRIC_SCOPE_MAX_IDS } from "@repo/api/src/types/document-metric-scope";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createTestAuthContext,
} from "../../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;
const mockRead = vi.hoisted(() => vi.fn());

vi.mock("@/app/documents/document-cost-scope-service", () => ({
  documentCostScopeService: { read: mockRead },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (auth: AuthContext, request: Request) => unknown) =>
    (request: Request) =>
      handler(mockAuthContext, request),
}));

import { POST } from "./route";

const UUID_A = "00000000-0000-4000-8000-0000000000a1";

function postCosts(body: unknown) {
  return POST(
    createMockRequest({
      url: "http://localhost:3002/documents/costs",
      method: "POST",
      body,
    }),
    { params: Promise.resolve({}) }
  );
}

describe("POST /documents/costs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    mockRead.mockResolvedValue({ ok: true, value: { artifacts: [] } });
  });

  it("forwards the card scope with the caller's org and user", async () => {
    const body = {
      artifactIds: [],
      scope: {
        assigneeIds: [UUID_A],
        includeUnassigned: true,
        tagIds: [UUID_A],
        favoritesOnly: true,
      },
    };
    const response = await postCosts(body);
    expect(response.status).toBe(200);
    expect(mockRead).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      body
    );
  });

  it("forwards the creator scope", async () => {
    const body = { artifactIds: [], scope: { createdById: UUID_A } };
    const response = await postCosts(body);
    expect(response.status).toBe(200);
    expect(mockRead).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      body
    );
  });

  it("forwards a project's any-artifact-type scope", async () => {
    const body = {
      artifactIds: [],
      scope: { allArtifactTypes: true, projectId: UUID_A },
    };
    const response = await postCosts(body);
    expect(response.status).toBe(200);
    expect(mockRead).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      body
    );
  });

  it("ISS-13669 forwards the paged filter expression to the cost service", async () => {
    const body = {
      artifactIds: [],
      scope: {
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            {
              field: DocumentListField.Owner,
              operator: ListFilterOperator.IsAnyOf,
              values: [UUID_A],
            },
          ],
        },
      },
    };
    const response = await postCosts(body);

    expect(response.status).toBe(200);
    expect(mockRead).toHaveBeenCalledWith(
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      body
    );
  });

  it("ISS-13669 refuses an unknown expression version before costing", async () => {
    const response = await postCosts({
      artifactIds: [],
      scope: { listQuery: { version: LIST_QUERY_EXPRESSION_VERSION + 1 } },
    });

    expect(response.status).toBe(400);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it("maps a refused custom-field facet to 400", async () => {
    mockRead.mockResolvedValueOnce({
      ok: false,
      error: CustomFieldQueryRejection.NotFilterable,
    });
    const response = await postCosts({ artifactIds: [], scope: {} });
    expect(response.status).toBe(400);
  });

  it.each([
    ["an unknown scope key", { ownerIds: [UUID_A] }],
    [
      "an owner set past the bound",
      {
        assigneeIds: Array.from(
          { length: DOCUMENT_METRIC_SCOPE_MAX_IDS + 1 },
          () => UUID_A
        ),
      },
    ],
    ["a malformed tag id", { tagIds: ["not-a-uuid"] }],
    ["an any-type scope naming no project", { allArtifactTypes: true }],
    [
      "an any-type scope beside a listing filter",
      { allArtifactTypes: true, projectId: UUID_A, search: "needle" },
    ],
  ])(
    "400s on %s rather than costing a different population",
    async (_name, scope) => {
      const response = await postCosts({ artifactIds: [], scope });
      expect(response.status).toBe(400);
      expect(mockRead).not.toHaveBeenCalled();
    }
  );
});
