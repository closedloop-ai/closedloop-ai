import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  DOCUMENT_SUMMARY_ID_BATCH_SIZE,
  type DocumentListSummary,
} from "@repo/api/src/types/document-list-summary";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createTestAuthContext,
} from "../../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;
const mockSummarize = vi.hoisted(() => vi.fn());

vi.mock("@/app/documents/document-summary-service", () => ({
  documentSummaryService: { summarizeScope: mockSummarize },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (auth: AuthContext, request: Request) => unknown) =>
    (request: Request) =>
      handler(mockAuthContext, request),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, resolveProjectId: vi.fn() };
});

import { resolveProjectId } from "@/lib/identifier-utils";
import { GET, POST } from "./route";

const UUID_A = "00000000-0000-4000-8000-0000000000a1";
const UUID_B = "00000000-0000-4000-8000-0000000000b1";

const SUMMARY: DocumentListSummary = {
  total: 41,
  producedByAgentSessions: 17,
  updatedInWindow: 9,
  neverEdited: 5,
  windowDays: 7,
};

function getSummary(url: string) {
  return GET(createMockRequest({ url }), {
    params: Promise.resolve({}),
  });
}

function postSummary(body: unknown) {
  return POST(
    createMockRequest({
      url: "http://localhost:3002/documents/summary",
      method: "POST",
      body,
    }),
    { params: Promise.resolve({}) }
  );
}

beforeEach(() => {
  mockAuthContext = createTestAuthContext();
  mockSummarize.mockResolvedValue({ ok: true, value: SUMMARY });
});

describe("GET /documents/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    mockSummarize.mockResolvedValue({ ok: true, value: SUMMARY });
    vi.mocked(resolveProjectId).mockImplementation(async (id: string) => id);
  });

  it("ISS-13669 forwards the paged list expression instead of dropping its filters", async () => {
    const expression: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: DocumentListField.Owner,
          operator: ListFilterOperator.IsAnyOf,
          values: [UUID_A],
        },
      ],
    };
    const query = new URLSearchParams({
      [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(expression),
    });
    const response = await getSummary(
      `http://localhost:3002/documents/summary?${query}`
    );

    expect(response.status).toBe(200);
    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({ listQuery: expression }),
      mockAuthContext.user.id
    );
  });

  it("ISS-13669 refuses a malformed list expression before the service", async () => {
    const response = await getSummary(
      `http://localhost:3002/documents/summary?${LIST_QUERY_EXPRESSION_PARAM}=%7B`
    );

    expect(response.status).toBe(400);
    expect(mockSummarize).not.toHaveBeenCalled();
  });

  it("ISS-13669 refuses duplicate expressions before the service", async () => {
    const query = new URLSearchParams();
    query.append(LIST_QUERY_EXPRESSION_PARAM, "{}");
    query.append(LIST_QUERY_EXPRESSION_PARAM, "{}");
    const response = await getSummary(
      `http://localhost:3002/documents/summary?${query}`
    );

    expect(response.status).toBe(400);
    expect(mockSummarize).not.toHaveBeenCalled();
  });

  it("forwards every subtype in the combined summary population", async () => {
    const types = [
      DocumentType.Prd,
      DocumentType.ImplementationPlan,
      DocumentType.Doc,
    ];
    const query = new URLSearchParams();
    for (const type of types) {
      query.append("types", type);
    }
    const response = await getSummary(
      `http://localhost:3002/documents/summary?${query}`
    );
    expect(response.status).toBe(200);
    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({ types }),
      mockAuthContext.user.id
    );
  });

  it("forwards the index filter and org-scopes the query", async () => {
    const response = await getSummary(
      "http://localhost:3002/documents/summary?type=DOC&unassignedProject=true"
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: SUMMARY });
    expect(mockSummarize).toHaveBeenCalledWith(
      {
        organizationId: mockAuthContext.user.organizationId,
        projectId: undefined,
        type: DocumentType.Doc,
        unassignedProject: true,
      },
      mockAuthContext.user.id
    );
  });

  it("forwards the creator scope", async () => {
    const createdById = "11111111-1111-4111-8111-111111111111";
    const response = await getSummary(
      `http://localhost:3002/documents/summary?createdById=${createdById}`
    );

    expect(response.status).toBe(200);
    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({ createdById }),
      mockAuthContext.user.id
    );
  });

  it("keeps EVERY status a caller repeated, not just the last", async () => {
    await getSummary(
      `http://localhost:3002/documents/summary?status=${IssueStatus.Todo}&status=${IssueStatus.Done}`
    );

    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({
        status: [IssueStatus.Todo, IssueStatus.Done],
      }),
      mockAuthContext.user.id
    );
  });

  it("404s a project the caller cannot resolve rather than summarizing the org", async () => {
    vi.mocked(resolveProjectId).mockResolvedValue(null);

    const response = await getSummary(
      "http://localhost:3002/documents/summary?projectId=PRD-42"
    );

    expect(response.status).toBe(404);
    expect(mockSummarize).not.toHaveBeenCalled();
  });

  it("resolves a project identifier to its id before counting", async () => {
    vi.mocked(resolveProjectId).mockResolvedValue("project-uuid");

    const response = await getSummary(
      "http://localhost:3002/documents/summary?projectId=PRD-42"
    );

    expect(response.status).toBe(200);
    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "project-uuid" }),
      mockAuthContext.user.id
    );
  });

  it.each([
    ["limit", "limit=10"],
    ["offset", "offset=10"],
    ["customFieldSortId", `customFieldSortId=${UUID_A}`],
    ["an unknown owner key", `ownerIds=${UUID_A}`],
    ["a non-literal favorites flag", "favoritesOnly=yes"],
    ["a malformed owner id", "assigneeIds=not-a-uuid"],
  ])(
    "400s on %s rather than summarizing a different population",
    async (_key, query) => {
      const response = await getSummary(
        `http://localhost:3002/documents/summary?${query}`
      );

      expect(response.status).toBe(400);
      expect(mockSummarize).not.toHaveBeenCalled();
    }
  );
});

describe("POST /documents/summary for long paged expressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    mockSummarize.mockResolvedValue({ ok: true, value: SUMMARY });
    vi.mocked(resolveProjectId).mockImplementation(async (id: string) => id);
  });

  it("ISS-13669 forwards a validated expression with the authenticated org", async () => {
    const listQuery: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: DocumentListField.Owner,
          operator: ListFilterOperator.IsAnyOf,
          values: [UUID_A],
        },
      ],
    };
    const query = new URLSearchParams({
      projectId: UUID_B,
      type: DocumentType.Prd,
      unassignedProject: "true",
      [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(listQuery),
    });
    query.append("status", DocumentStatus.Draft);
    query.append("status", DocumentStatus.InReview);
    const response = await postSummary({ query: query.toString() });

    expect(response.status).toBe(200);
    expect(resolveProjectId).toHaveBeenCalledWith(
      UUID_B,
      mockAuthContext.user.organizationId
    );
    expect(mockSummarize).toHaveBeenCalledWith(
      expect.objectContaining({
        type: DocumentType.Prd,
        unassignedProject: true,
        listQuery,
        projectId: UUID_B,
        status: [DocumentStatus.Draft, DocumentStatus.InReview],
        organizationId: mockAuthContext.user.organizationId,
      }),
      mockAuthContext.user.id
    );
  });

  it("ISS-13669 refuses an unknown body expression before the service", async () => {
    const response = await postSummary({
      query: `${LIST_QUERY_EXPRESSION_PARAM}=${encodeURIComponent(
        JSON.stringify({ version: LIST_QUERY_EXPRESSION_VERSION + 1 })
      )}`,
    });

    expect(response.status).toBe(400);
    expect(mockSummarize).not.toHaveBeenCalled();
  });

  it("ISS-13669 POST and GET resolve the same mixed filter scope", async () => {
    const query = new URLSearchParams({
      projectId: UUID_B,
      type: DocumentType.Prd,
      unassignedProject: "true",
    });
    query.append("status", DocumentStatus.Draft);
    query.append("status", DocumentStatus.InReview);
    query.set(
      LIST_QUERY_EXPRESSION_PARAM,
      serializeListQueryExpression({ version: LIST_QUERY_EXPRESSION_VERSION })
    );
    const getResponse = await getSummary(
      `http://localhost:3002/documents/summary?${query}`
    );
    const getScope = mockSummarize.mock.calls[0]?.[0];
    mockSummarize.mockClear();
    const postResponse = await postSummary({ query: query.toString() });

    expect(getResponse.status).toBe(200);
    expect(postResponse.status).toBe(200);
    expect(getScope).toMatchObject({
      projectId: UUID_B,
      type: DocumentType.Prd,
      unassignedProject: true,
      status: [DocumentStatus.Draft, DocumentStatus.InReview],
    });
    expect(mockSummarize).toHaveBeenCalledWith(
      getScope,
      mockAuthContext.user.id
    );
  });
});

it("forwards repeated owner and tag facets, favorites and custom-field facets with the caller", async () => {
  const facets = [
    {
      fieldId: UUID_A,
      operator: CustomFieldFilterOperator.IsAnyOf,
      values: ["x"],
    },
  ];
  const query = new URLSearchParams();
  query.append("assigneeIds", UUID_A);
  query.append("assigneeIds", UUID_B);
  query.append("tagIds", UUID_B);
  query.set("includeUnassigned", "true");
  query.set("favoritesOnly", "true");
  query.set("customFieldFilters", JSON.stringify(facets));
  const response = await getSummary(
    `http://localhost:3002/documents/summary?${query}`
  );
  expect(response.status).toBe(200);
  expect(mockSummarize).toHaveBeenLastCalledWith(
    expect.objectContaining({
      assigneeIds: [UUID_A, UUID_B],
      tagIds: [UUID_B],
      includeUnassigned: true,
      favoritesOnly: true,
      customFieldFilters: facets,
      organizationId: mockAuthContext.user.organizationId,
    }),
    mockAuthContext.user.id
  );
});

it("summarizes the window as a window, never as its three wire parts", async () => {
  const query = new URLSearchParams({
    dateField: ArtifactDateField.CreatedAt,
    dateFrom: "2026-03-10T00:00:00.000Z",
    dateTo: "2026-03-20T00:00:00.000Z",
  });

  const response = await getSummary(
    `http://localhost:3002/documents/summary?${query}`
  );

  expect(response.status).toBe(200);
  const scope = mockSummarize.mock.lastCall?.[0];
  expect(scope).toMatchObject({
    dateWindow: {
      field: ArtifactDateField.CreatedAt,
      from: new Date("2026-03-10T00:00:00.000Z"),
      to: new Date("2026-03-20T00:00:00.000Z"),
    },
  });
  for (const part of ["dateField", "dateFrom", "dateTo"]) {
    expect(scope).not.toHaveProperty(part);
  }
});

it("rejects a partial window rather than summarizing the whole population", async () => {
  const response = await getSummary(
    "http://localhost:3002/documents/summary?dateTo=2026-03-20T00:00:00.000Z"
  );

  expect(response.status).toBe(400);
  expect(mockSummarize).not.toHaveBeenCalled();
});

it("maps a refused custom-field facet to 400", async () => {
  mockSummarize.mockResolvedValueOnce({
    ok: false,
    error: CustomFieldQueryRejection.UnknownField,
  });
  const response = await getSummary(
    `http://localhost:3002/documents/summary?customFieldFilters=${encodeURIComponent(
      JSON.stringify([
        { fieldId: UUID_A, operator: CustomFieldFilterOperator.IsNotEmpty },
      ])
    )}`
  );
  expect(response.status).toBe(400);
});

it("retains repeated exact IDs and explicit empty cohorts", async () => {
  const ids = [
    "00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-000000000002",
  ];
  const response = await getSummary(
    `http://localhost:3002/documents/summary?artifactIds=${ids[0]}&artifactIds=${ids[1]}`
  );
  expect(response.status).toBe(200);
  expect(mockSummarize).toHaveBeenLastCalledWith(
    expect.objectContaining({
      artifactIds: ids,
      organizationId: mockAuthContext.user.organizationId,
    }),
    mockAuthContext.user.id
  );
  const empty = await getSummary(
    "http://localhost:3002/documents/summary?artifactIds="
  );
  expect(empty.status).toBe(200);
  expect(mockSummarize).toHaveBeenLastCalledWith(
    expect.objectContaining({ artifactIds: [] }),
    mockAuthContext.user.id
  );
});

it("rejects unbounded and malformed exact cohorts", async () => {
  const params = new URLSearchParams();
  for (let i = 0; i < DOCUMENT_SUMMARY_ID_BATCH_SIZE + 1; i += 1) {
    params.append("artifactIds", "00000000-0000-4000-8000-000000000001");
  }
  expect(
    (await getSummary(`http://localhost:3002/documents/summary?${params}`))
      .status
  ).toBe(400);
  expect(
    (
      await getSummary(
        "http://localhost:3002/documents/summary?artifactIds=invalid"
      )
    ).status
  ).toBe(400);
});
