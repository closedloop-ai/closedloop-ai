import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { BranchStatus, BranchViewerScope } from "@repo/api/src/types/branch";
import {
  BranchListFacetAvailability,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import {
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import {
  LIST_PAGE_CAPABILITY,
  ListPageMode,
  ListPageRefusal,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_SORT_RULES,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
  ListSortDirection,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { ListQuerySource } from "@repo/api/src/types/list-query-observability";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRequestListQueryLogFields,
  runWithRequestSpanAttribution,
} from "@/lib/observability/request-span-attribution";

const mocks = vi.hoisted(() => ({
  auth: {
    user: { id: "user-1", clerkId: "clerk-1", organizationId: "org-1" },
    authMethod: "session",
    apiKeyScopes: undefined as ApiKeyScope[] | undefined,
  },
  listBranches: vi.fn(),
  readBranchListKeyset: vi.fn(),
  readBranchListKeysetGroups: vi.fn(),
  evaluate: vi.fn(),
}));

vi.mock("@/lib/feature-flags/server-feature-flag-evaluation", () => ({
  evaluateServerFeatureFlagForDistinctId: (...args: unknown[]) =>
    mocks.evaluate(...args),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(mocks.auth, request),
}));

vi.mock("./branch-read-service", async () => {
  const actual = await vi.importActual<typeof import("./branch-read-service")>(
    "./branch-read-service"
  );
  return {
    ...actual,
    branchReadService: {
      ...actual.branchReadService,
      listBranches: mocks.listBranches,
    },
  };
});

vi.mock("./branch-list-keyset-read", () => ({
  readBranchListKeyset: mocks.readBranchListKeyset,
  readBranchListKeysetGroups: mocks.readBranchListKeysetGroups,
}));

import { resetHeldBranchStatusOrderings } from "./branch-status-ordering";
import { GET } from "./route";

const PAGE_NOW = "2026-08-20T12:00:00.000Z";

describe("GET /branches?pageMode=keyset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHeldBranchStatusOrderings();
    mocks.evaluate.mockResolvedValue(null);
    mocks.listBranches.mockResolvedValue({
      viewerScope: BranchViewerScope.Organization,
      total: 0,
      hasMore: false,
      items: [],
    });
    mocks.readBranchListKeyset.mockResolvedValue({
      ok: true,
      body: keysetPage(),
    });
  });

  it("serves the keyset arm with the parsed request, the caller's scope and the viewer's status ordering, and never the offset arms", async () => {
    mocks.evaluate.mockResolvedValue(true);
    const listQuery = expression({
      filters: [
        {
          field: BranchListField.Status,
          operator: ListFilterOperator.IsAnyOf,
          values: [BranchStatus.Open],
        },
      ],
      sorts: [
        { field: BranchListField.Sessions, direction: ListSortDirection.Desc },
        { field: BranchListField.Name, direction: ListSortDirection.Asc },
      ],
    });

    const { response, logFields } = await get(
      keysetUrl({
        [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(listQuery),
        search: "alpha",
        limit: "25",
        cursor: "cursor-1",
      })
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ success: true, data: keysetPage() });
    expect(mocks.readBranchListKeyset.mock.calls).toEqual([
      [
        {
          pageMode: ListPageMode.Keyset,
          listQuery,
          search: "alpha",
          limit: 25,
          cursor: "cursor-1",
        },
        {
          organizationId: "org-1",
          viewerId: "user-1",
          tagPermissions: expect.any(Object),
        },
        ROOT_FIRST_BRANCH_STATUS_ORDERING,
      ],
    ]);
    expect(mocks.listBranches).not.toHaveBeenCalled();
    expect(logFields).toMatchObject({
      list_query_source: ListQuerySource.Canonical,
      list_query_matched_count: 7,
      list_query_result_count: 0,
    });
  });

  it("resolves the default status ordering when the viewer's flag is off", async () => {
    mocks.evaluate.mockResolvedValue(false);

    await get(keysetUrl({ limit: "10" }));

    expect(mocks.readBranchListKeyset.mock.calls[0]?.[2]).toBe(
      DEFAULT_BRANCH_STATUS_ORDERING
    );
  });

  it("keeps pageMode=server and the legacy arm on the offset read", async () => {
    const server = await get(
      `https://api.example.test/branches?pageMode=${BranchListPageMode.Server}&limit=25`
    );
    const legacy = await get("https://api.example.test/branches?limit=25");

    expect([server.response.status, legacy.response.status]).toEqual([
      200, 200,
    ]);
    expect(mocks.listBranches).toHaveBeenCalledTimes(2);
    expect(mocks.readBranchListKeyset).not.toHaveBeenCalled();
  });

  it("answers a refused read with the refusal code and its details", async () => {
    mocks.readBranchListKeyset.mockResolvedValue({
      ok: false,
      refused: {
        code: ListPageRefusal.CursorQueryMismatch,
        details: { reason: "identity" },
      },
    });

    const { response } = await get(keysetUrl({ limit: "10", cursor: "c" }));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      success: false,
      code: ListPageRefusal.CursorQueryMismatch,
      details: { reason: "identity" },
    });
  });

  it.each([
    ["a legacy filter param", { limit: "10", status: "open" }],
    ["an offset", { limit: "10", offset: "20" }],
    ["a group axis", { limit: "10", groupBy: BranchListField.Status }],
    ["no limit", {}],
  ])(
    "refuses a keyset request carrying %s before any read",
    async (_name, params) => {
      const { response } = await get(keysetUrl(params));

      expect(response.status).toBe(400);
      expect(mocks.readBranchListKeyset).not.toHaveBeenCalled();
      expect(mocks.listBranches).not.toHaveBeenCalled();
    }
  );

  it("serves view=groups from the groups read with the parsed grouping, and answers its refusal with the code", async () => {
    const groups = {
      groups: [{ key: BranchStatus.Open, count: 7 }],
      total: 7,
      pageInfo: { capability: LIST_PAGE_CAPABILITY, limit: 25, now: PAGE_NOW },
    };
    mocks.readBranchListKeysetGroups.mockResolvedValueOnce({
      ok: true,
      body: groups,
    });
    mocks.readBranchListKeysetGroups.mockResolvedValueOnce({
      ok: false,
      refused: {
        code: ListQueryRefusal.UnsupportedField,
        details: { field: BranchListField.Name },
      },
    });
    const url = keysetUrl({
      limit: "25",
      view: ListPageView.Groups,
      groupBy: BranchListField.Status,
      secondaryGroupBy: BranchListField.Owner,
    });

    const served = await get(url);
    const refused = await get(url);

    expect(served.response.status).toBe(200);
    expect(await served.response.json()).toEqual({
      success: true,
      data: groups,
    });
    expect(mocks.readBranchListKeysetGroups.mock.calls[0]).toEqual([
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        view: ListPageView.Groups,
        groupBy: BranchListField.Status,
        secondaryGroupBy: BranchListField.Owner,
      },
      {
        organizationId: "org-1",
        viewerId: "user-1",
        tagPermissions: expect.any(Object),
      },
      DEFAULT_BRANCH_STATUS_ORDERING,
    ]);
    expect(refused.response.status).toBe(400);
    expect(await refused.response.json()).toMatchObject({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: BranchListField.Name },
    });
    expect(mocks.readBranchListKeyset).not.toHaveBeenCalled();
  });

  it("pages one group's members through the rows read, without aggregates when asked", async () => {
    await get(
      keysetUrl({
        limit: "25",
        groupBy: BranchListField.Owner,
        groupKey: "owner-1",
        secondaryGroupBy: BranchListField.Repo,
        secondaryGroupKey: "acme/widgets",
        includeAggregates: "false",
      })
    );

    expect(mocks.readBranchListKeyset.mock.calls[0]?.[0]).toEqual({
      pageMode: ListPageMode.Keyset,
      limit: 25,
      groupBy: BranchListField.Owner,
      groupKey: "owner-1",
      secondaryGroupBy: BranchListField.Repo,
      secondaryGroupKey: "acme/widgets",
      includeAggregates: false,
    });
    expect(mocks.readBranchListKeysetGroups).not.toHaveBeenCalled();
  });

  it.each([
    ["view=groups without a groupBy", { view: ListPageView.Groups }],
    [
      "a secondaryGroupBy equal to its groupBy",
      {
        view: ListPageView.Groups,
        groupBy: BranchListField.Owner,
        secondaryGroupBy: BranchListField.Owner,
      },
    ],
    [
      "includeAggregates=false off a member page",
      { includeAggregates: "false" },
    ],
  ])("refuses %s before any read", async (_name, params) => {
    const { response } = await get(keysetUrl({ limit: "10", ...params }));

    expect(response.status).toBe(400);
    expect(mocks.readBranchListKeyset).not.toHaveBeenCalled();
    expect(mocks.readBranchListKeysetGroups).not.toHaveBeenCalled();
  });

  it("accepts a sort rule on every sortable field at once and refuses an unsortable field and an unsupported operator", async () => {
    const sortable = [
      BranchListField.Name,
      BranchListField.Owner,
      BranchListField.Sessions,
      BranchListField.Changes,
      BranchListField.Status,
      BranchListField.PullRequest,
      BranchListField.LastActivity,
      BranchListField.Repo,
      BranchListField.Priority,
    ];
    const sorts = sortable.map((field) => ({
      field,
      direction: ListSortDirection.Asc,
    }));
    const statusFor = async (listQuery: ListQueryExpression) => {
      const { response } = await get(
        keysetUrl({
          limit: "10",
          [LIST_QUERY_EXPRESSION_PARAM]:
            serializeListQueryExpression(listQuery),
        })
      );
      const body = await response.json();
      return response.status === 200 ? 200 : body.code;
    };

    expect(sortable.length).toBeLessThanOrEqual(LIST_QUERY_MAX_SORT_RULES);
    expect(
      await Promise.all([
        statusFor(expression({ sorts })),
        statusFor(
          expression({
            sorts: [
              { field: BranchListField.Tags, direction: ListSortDirection.Asc },
            ],
          })
        ),
        statusFor(
          expression({
            filters: [
              {
                field: BranchListField.Changes,
                operator: ListFilterOperator.IsAnyOf,
                values: ["1"],
              },
            ],
          })
        ),
      ])
    ).toEqual([
      200,
      ListQueryRefusal.UnsupportedField,
      ListQueryRefusal.UnsupportedOperator,
    ]);
  });
});

function expression(
  parts: Pick<ListQueryExpression, "filters" | "sorts">
): ListQueryExpression {
  return { version: LIST_QUERY_EXPRESSION_VERSION, ...parts };
}

function keysetUrl(params: Record<string, string>): string {
  const search = new URLSearchParams({
    pageMode: ListPageMode.Keyset,
    ...params,
  });
  return `https://api.example.test/branches?${search.toString()}`;
}

async function get(url: string) {
  return await runWithRequestSpanAttribution(async () => {
    const response = await GET(new NextRequest(url, { method: "GET" }), {
      params: Promise.resolve({}),
    });
    return { response, logFields: getRequestListQueryLogFields() };
  });
}

function keysetPage() {
  return {
    items: [],
    total: 7,
    hasMore: false,
    facets: {
      [BranchListField.Status]: {
        availability: BranchListFacetAvailability.Complete,
        options: [{ value: BranchStatus.Open, count: 7 }],
      },
    },
    pageInfo: { capability: LIST_PAGE_CAPABILITY, limit: 25, now: PAGE_NOW },
    viewerScope: BranchViewerScope.Organization,
  };
}
