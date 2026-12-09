import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DOCUMENT_LIST_FACET_FIELDS_PARAM } from "@repo/api/src/types/document-list-query-capabilities";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageRefusal,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { Result } from "@repo/api/src/types/result";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  type DocumentsKeysetViewState,
  documentsKeysetQuery,
} from "@repo/app/documents/lib/documents-keyset-query";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  documentsRouteMocks,
  documentsRouteModuleMocks,
  setDocumentsRouteAuthProvider,
} from "@/__tests__/support/documents/documents-route.test-mocks";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

const keysetMocks = vi.hoisted(() => ({ readDocumentListKeyset: vi.fn() }));

vi.mock("@/app/documents/document-list-keyset", () => ({
  readDocumentListKeyset: keysetMocks.readDocumentListKeyset,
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

import { resolveProjectId } from "@/lib/identifier-utils";
import { GET } from "./route";

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const ASSIGNEE_ID = "44444444-4444-4444-8444-444444444444";
const EXPRESSION: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  filters: [
    {
      field: DocumentListField.Status,
      operator: ListFilterOperator.IsAnyOf,
      values: [IssueStatus.Todo],
    },
  ],
  sorts: [{ field: DocumentListField.Title, direction: ListSortDirection.Asc }],
};

const CUSTOM_FIELD_A = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}0190a7e2-0000-7000-8000-00000000000a`;
const CUSTOM_FIELD_B = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}0190a7e2-0000-7000-8000-00000000000b`;

const CLIENT_STATE: DocumentsKeysetViewState = {
  filters: initialArtifactFilters,
  extensionFilters: {},
  groupBy: "none",
  secondaryGroupBy: "none",
  sortBy: null,
  sortDir: "asc",
  currentUserId: "user-1",
  facetFields: [],
  collapsedGroups: {},
  showEmptyGroups: true,
  showEmptySubgroups: true,
  groupOrder: "custom",
  secondaryGroupOrder: "asc",
  layout: "list",
};

let mockAuthContext: AuthContext;

describe("GET /documents?pageMode=keyset (ISS-13034)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    setDocumentsRouteAuthProvider(() => mockAuthContext);
    vi.mocked(resolveProjectId).mockImplementation(async (id: string) => id);
    keysetMocks.readDocumentListKeyset.mockResolvedValue({
      ok: true,
      body: { items: [], hasMore: false, total: 0 },
    });
  });

  it("reads the keyset page with the parsed expression and the caller's scope", async () => {
    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        listQuery: JSON.stringify(EXPRESSION),
        projectId: PROJECT_ID,
        search: "  lamp ",
      })
    );
    expect(response.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        listQuery: EXPRESSION,
        search: "lamp",
      },
      {
        organizationId: mockAuthContext.user.organizationId,
        viewerUserId: mockAuthContext.user.id,
        projectId: PROJECT_ID,
      }
    );
    expect(
      documentsRouteMocks.findArrayWithContinuation
    ).not.toHaveBeenCalled();
  });

  it.each([
    ["filter and sort", { [DOCUMENT_LIST_FACET_FIELDS_PARAM]: CUSTOM_FIELD_A }],
    [
      "group headers",
      {
        view: ListPageView.Groups,
        groupBy: DocumentListField.StatusRoot,
        secondaryGroupBy: DocumentListField.Owner,
      },
    ],
    [
      "two-level group cell",
      {
        groupBy: DocumentListField.StatusRoot,
        groupKey: ARTIFACT_STATUS_ROOT.InProgress,
        secondaryGroupBy: DocumentListField.Owner,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    ],
  ] as const)(
    "keeps the %s path on one bounded keyset read",
    async (_name, controls) => {
      const response = await getDocuments(
        keysetUrl({
          limit: "3",
          listQuery: JSON.stringify(EXPRESSION),
          ...controls,
        })
      );

      expect(response.status).toBe(200);
      const [query] = keysetMocks.readDocumentListKeyset.mock.calls[0] ?? [];
      expect(query).toMatchObject({ limit: 3, listQuery: EXPRESSION });
      expect(
        documentsRouteMocks.findArrayWithContinuation
      ).not.toHaveBeenCalled();
    }
  );

  it("passes every scope param through to the read", async () => {
    const search = new URLSearchParams([
      ["pageMode", ListPageMode.Keyset],
      ["limit", "25"],
      ["type", DocumentType.Prd],
      ["types", DocumentType.Feature],
      ["types", DocumentType.ImplementationPlan],
      ["unassignedProject", "true"],
      ["assigneeId", ASSIGNEE_ID],
      ["createdById", ASSIGNEE_ID],
      ["recencyDays", "30"],
      ["includeArchivedProjects", "false"],
      ["hideCompletedItems", "true"],
    ]);
    const response = await getDocuments(
      `http://localhost:3002/documents?${search.toString()}`
    );
    expect(response.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledTimes(1);
    const [, scope] = keysetMocks.readDocumentListKeyset.mock.calls[0] ?? [];
    expect(scope).toStrictEqual({
      organizationId: mockAuthContext.user.organizationId,
      viewerUserId: mockAuthContext.user.id,
      type: DocumentType.Prd,
      types: [DocumentType.Feature, DocumentType.ImplementationPlan],
      projectId: undefined,
      unassignedProject: true,
      assigneeId: ASSIGNEE_ID,
      createdById: ASSIGNEE_ID,
      recencyDays: 30,
      includeArchivedProjects: false,
      hideCompletedItems: true,
    });
  });

  it.each([
    ["one", [CUSTOM_FIELD_A]],
    ["repeated", [CUSTOM_FIELD_A, CUSTOM_FIELD_B]],
  ])(
    "reads %s facetFields param as the list of fields to count (ISS-13111)",
    async (_name, facetFields) => {
      const search = new URLSearchParams([
        ["pageMode", ListPageMode.Keyset],
        ["limit", "25"],
        ...facetFields.map(
          (field) =>
            [DOCUMENT_LIST_FACET_FIELDS_PARAM, field] as [string, string]
        ),
      ]);
      const response = await getDocuments(
        `http://localhost:3002/documents?${search.toString()}`
      );
      expect(response.status).toBe(200);
      const [query] = keysetMocks.readDocumentListKeyset.mock.calls[0] ?? [];
      expect(query).toMatchObject({ facetFields });
    }
  );

  it("refuses a facetFields entry that is not a custom field (ISS-13111)", async () => {
    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        [DOCUMENT_LIST_FACET_FIELDS_PARAM]: DocumentListField.Owner,
      })
    );
    expect(response.status).toBe(400);
    expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
  });

  it.each([CustomFieldType.Number, CustomFieldType.Date])(
    "AC-PR-01 accepts a client-built %s range with empty rows through the route",
    async (fieldType) => {
      const columnId = documentCustomFieldColumnId(
        CUSTOM_FIELD_A.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length)
      );
      const expression = documentsKeysetQuery(
        {
          ...CLIENT_STATE,
          customFieldTypes: { [columnId]: fieldType },
          extensionFilters: {
            [columnId]: {
              min: fieldType === CustomFieldType.Date ? 1_735_689_600_000 : 2,
            },
          },
        },
        new Date("2026-10-29T18:00:00.000Z")
      ).expression;
      const response = await getDocuments(
        keysetUrl({ limit: "25", listQuery: JSON.stringify(expression) })
      );
      expect(response.status).toBe(200);
      expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
        expect.objectContaining({ listQuery: expression }),
        expect.any(Object)
      );
      expect(expression.filters?.[0]).toMatchObject({ includeEmpty: true });
    }
  );

  it("AC-PR-06 accepts a client-built option plus No value through the route", async () => {
    const columnId = documentCustomFieldColumnId(
      CUSTOM_FIELD_A.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length)
    );
    const expression = documentsKeysetQuery(
      {
        ...CLIENT_STATE,
        extensionFilters: {
          [columnId]: {
            selectedValues: [
              CUSTOM_FIELD_B.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length),
              ARTIFACT_GROUP_NO_VALUE,
            ],
          },
        },
      },
      new Date("2026-10-29T18:00:00.000Z")
    ).expression;
    const response = await getDocuments(
      keysetUrl({ limit: "25", listQuery: JSON.stringify(expression) })
    );
    expect(response.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
      expect.objectContaining({ listQuery: expression }),
      expect.any(Object)
    );
  });

  it("resolves a saved Enum display label to the option id before the route", async () => {
    const columnId = documentCustomFieldColumnId(
      CUSTOM_FIELD_A.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length)
    );
    const optionId = CUSTOM_FIELD_B.slice(
      LIST_QUERY_CUSTOM_FIELD_PREFIX.length
    );
    const expression = documentsKeysetQuery(
      {
        ...CLIENT_STATE,
        customFieldTypes: { [columnId]: CustomFieldType.Enum },
        customFieldOptions: {
          [columnId]: [{ id: optionId, name: "High" }],
        },
        extensionFilters: { [columnId]: { selectedValues: ["High"] } },
      },
      new Date("2026-10-29T18:00:00.000Z")
    ).expression;
    const response = await getDocuments(
      keysetUrl({ limit: "25", listQuery: JSON.stringify(expression) })
    );
    expect(response.status).toBe(200);
    expect(expression.filters?.[0]).toMatchObject({
      values: [optionId],
    });
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
      expect.objectContaining({ listQuery: expression }),
      expect.any(Object)
    );
  });

  it.each([2, ""])(
    "refuses an unencoded or malformed custom bound %s",
    async (min) => {
      const expression: ListQueryExpression = {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: CUSTOM_FIELD_A,
            operator: ListFilterOperator.IsBetween,
            min,
          },
        ],
      };
      const response = await getDocuments(
        keysetUrl({ limit: "25", listQuery: JSON.stringify(expression) })
      );
      expect(response.status).toBe(400);
      expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
    }
  );

  it("passes a two-level group cell's both keys to the read (ISS-13111)", async () => {
    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        groupBy: DocumentListField.StatusRoot,
        groupKey: ARTIFACT_STATUS_ROOT.InProgress,
        secondaryGroupBy: DocumentListField.Owner,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      })
    );
    expect(response.status).toBe(200);
    const [query] = keysetMocks.readDocumentListKeyset.mock.calls[0] ?? [];
    expect(query).toMatchObject({
      groupBy: DocumentListField.StatusRoot,
      groupKey: ARTIFACT_STATUS_ROOT.InProgress,
      secondaryGroupBy: DocumentListField.Owner,
      secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
    });
  });

  it("accepts aggregate-free cell reads but refuses it on top-level rows", async () => {
    const cell = await getDocuments(
      keysetUrl({
        limit: "25",
        groupBy: DocumentListField.StatusRoot,
        groupKey: "draft",
        includeAggregates: "false",
      })
    );
    expect(cell.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
      expect.objectContaining({ includeAggregates: false }),
      expect.any(Object)
    );
    keysetMocks.readDocumentListKeyset.mockClear();
    const topLevel = await getDocuments(
      keysetUrl({ limit: "25", includeAggregates: "false" })
    );
    expect(topLevel.status).toBe(400);
    expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
  });

  it("forwards a two-level headers read and preserves its exact nested counts", async () => {
    const groups = [
      {
        key: ARTIFACT_STATUS_ROOT.InProgress,
        count: 7,
        subgroups: [
          { key: ASSIGNEE_ID, count: 5 },
          { key: null, count: 2 },
        ],
      },
    ];
    keysetMocks.readDocumentListKeyset.mockResolvedValue({
      ok: true,
      body: { groups, total: 7 },
    });

    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        view: ListPageView.Groups,
        groupBy: DocumentListField.StatusRoot,
        secondaryGroupBy: DocumentListField.Owner,
      })
    );

    expect(response.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).toHaveBeenCalledWith(
      expect.objectContaining({
        view: ListPageView.Groups,
        groupBy: DocumentListField.StatusRoot,
        secondaryGroupBy: DocumentListField.Owner,
      }),
      expect.any(Object)
    );
    expect(await response.json()).toMatchObject({ data: { groups, total: 7 } });
  });

  it("preserves complete server facets beside a bounded first page", async () => {
    const facets = {
      [CUSTOM_FIELD_A]: {
        availability: BranchListFacetAvailability.Complete,
        options: [
          { value: "option-on-page-one", count: 1 },
          { value: "option-after-page-one", count: 4 },
        ],
      },
    };
    keysetMocks.readDocumentListKeyset.mockResolvedValue({
      ok: true,
      body: {
        items: [],
        hasMore: true,
        nextCursor: "next",
        total: 5,
        facets,
      },
    });

    const response = await getDocuments(
      keysetUrl({
        limit: "1",
        [DOCUMENT_LIST_FACET_FIELDS_PARAM]: CUSTOM_FIELD_A,
      })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { hasMore: true, total: 5, facets },
    });
  });

  it.each([
    [
      "a secondary group without a primary",
      { view: ListPageView.Groups, secondaryGroupBy: DocumentListField.Owner },
    ],
    [
      "a secondary group on the primary's own field",
      {
        view: ListPageView.Groups,
        groupBy: DocumentListField.Owner,
        secondaryGroupBy: DocumentListField.Owner,
      },
    ],
    [
      "a secondary key on a headers view",
      {
        view: ListPageView.Groups,
        groupBy: DocumentListField.StatusRoot,
        secondaryGroupBy: DocumentListField.Owner,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    ],
    [
      "a rows view naming a secondary group but no cell key",
      {
        groupBy: DocumentListField.StatusRoot,
        groupKey: ARTIFACT_STATUS_ROOT.InProgress,
        secondaryGroupBy: DocumentListField.Owner,
      },
    ],
    [
      "a secondary key without a secondary group",
      {
        groupBy: DocumentListField.StatusRoot,
        groupKey: ARTIFACT_STATUS_ROOT.InProgress,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    ],
  ])("refuses %s at the boundary (ISS-13111)", async (_name, params) => {
    const response = await getDocuments(keysetUrl({ limit: "25", ...params }));
    expect(response.status).toBe(400);
    expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
  });

  it("refuses a legacy facet sent beside listQuery, naming its field", async () => {
    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        listQuery: JSON.stringify(EXPRESSION),
        status: IssueStatus.Done,
      })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: ListQueryRefusal.Malformed,
      details: { field: DocumentListField.Status },
    });
    expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
  });

  it("refuses a sort on a field the documents list cannot sort by", async () => {
    const response = await getDocuments(
      keysetUrl({
        limit: "25",
        listQuery: JSON.stringify({
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [
            {
              field: DocumentListField.Favorites,
              direction: ListSortDirection.Asc,
            },
          ],
        }),
      })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: DocumentListField.Favorites },
    });
  });

  it("answers a read refusal with its wire code", async () => {
    keysetMocks.readDocumentListKeyset.mockResolvedValue({
      ok: false,
      refused: { code: ListPageRefusal.CursorQueryMismatch, details: {} },
    });
    const response = await getDocuments(
      keysetUrl({ limit: "25", cursor: "e30" })
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: ListPageRefusal.CursorQueryMismatch,
    });
  });

  it("keeps a request without pageMode on the legacy arms", async () => {
    documentsRouteMocks.findArrayWithContinuation.mockResolvedValue(
      Result.ok({
        items: [],
        continuation: { total: 0, offset: 0, pageCount: 0, hasMore: false },
      })
    );
    const response = await getDocuments(
      "http://localhost:3002/documents?limit=25"
    );
    expect(response.status).toBe(200);
    expect(keysetMocks.readDocumentListKeyset).not.toHaveBeenCalled();
    expect(documentsRouteMocks.findArrayWithContinuation).toHaveBeenCalled();
  });
});

function keysetUrl(params: Record<string, string>): string {
  const search = new URLSearchParams({
    pageMode: ListPageMode.Keyset,
    ...params,
  });
  return `http://localhost:3002/documents?${search.toString()}`;
}

function getDocuments(url: string) {
  return GET(
    new NextRequest(url, { method: "GET" }),
    createMockRouteContext({})
  );
}
