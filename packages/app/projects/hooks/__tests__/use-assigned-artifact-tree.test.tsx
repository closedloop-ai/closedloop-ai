import type { Artifact } from "@repo/api/src/types/artifact";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM,
  ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS,
  ASSIGNED_ARTIFACT_TREE_PATH,
  type ProjectTreeResponse,
  type TreeNode,
} from "@repo/api/src/types/project-tree";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { projectTreeKeys } from "../project-tree-keys";
import {
  assignedArtifactTreeKeys,
  assignedArtifactTreePath,
  useAssignedArtifactTree,
} from "../use-assigned-artifact-tree";

const mockApiClient = {
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const ASSIGNEE_ID = "11111111-1111-7111-8111-111111111111";
const NODE_ID = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";

function makeNode(id: string): TreeNode {
  const artifact = {
    id,
    name: id,
    sortOrder: 1000,
    type: ArtifactType.Document,
  } as unknown as Artifact;
  return { root: artifact, children: [] };
}

function makeTree(...nodes: TreeNode[]): ProjectTreeResponse {
  return { nodes, externalParents: [] };
}

describe("useAssignedArtifactTree", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches the merged assignee tree from the single assigned-tree endpoint", async () => {
    const queryClient = createTestQueryClient();
    const response = makeTree(makeNode(NODE_ID));
    mockApiClient.get.mockResolvedValue(response);

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(response);
    });
    expect(mockApiClient.get).toHaveBeenCalledWith(
      `${ASSIGNED_ARTIFACT_TREE_PATH}?${ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM}=${ASSIGNEE_ID}`
    );
    expect(assignedArtifactTreePath(ASSIGNEE_ID)).toBe(
      `${ASSIGNED_ARTIFACT_TREE_PATH}?${ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM}=${ASSIGNEE_ID}`
    );
    expect(
      queryClient.getQueryData(assignedArtifactTreeKeys.detail(ASSIGNEE_ID))
    ).toEqual(response);
  });

  it("issues no request and reports null data when disabled", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(makeTree());

    const { result } = renderHook(
      () => useAssignedArtifactTree(ASSIGNEE_ID, { enabled: false }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(mockApiClient.get).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
    expect(result.current.isError).toBe(false);
  });

  it("issues no request without an assignee to scope to", async () => {
    const queryClient = createTestQueryClient();

    const { result } = renderHook(() => useAssignedArtifactTree(null), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(mockApiClient.get).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
  });

  it("surfaces a failed read as an error rather than an empty tree", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockRejectedValue(new Error("boom"));

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.data).toBeNull();
  });

  it("rejects a malformed 200 instead of caching a body the board would crash on", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue({});

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.data).toBeNull();
    expect(
      queryClient.getQueryData(assignedArtifactTreeKeys.detail(ASSIGNEE_ID))
    ).toBeUndefined();
  });

  it("accepts a payload carrying server fields this client does not know", async () => {
    const queryClient = createTestQueryClient();
    const response = {
      ...makeTree(makeNode(NODE_ID)),
      truncation: {
        anchorsIncluded: 500,
        anchorsMatchedAtLeast: 501,
        reasons: ["anchor_cap"],
      },
      someFutureField: true,
    };
    mockApiClient.get.mockResolvedValue(response);

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(response);
    });
    expect(result.current.isError).toBe(false);
  });

  it("nests its cache key under the canonical project-tree prefix the mutations invalidate", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(makeTree(makeNode(NODE_ID)));

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });
    await waitFor(() => {
      expect(result.current.data).not.toBeNull();
    });

    queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });

    expect(
      queryClient.getQueryState(assignedArtifactTreeKeys.detail(ASSIGNEE_ID))
        ?.isInvalidated
    ).toBe(true);
  });
});

describe("assigned-artifact tree request count", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fires exactly one request through the assigned-tree endpoint", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(makeTree(makeNode(NODE_ID)));

    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(mockApiClient.get).toHaveBeenCalledTimes(1);
    expect(mockApiClient.get).toHaveBeenCalledWith(
      assignedArtifactTreePath(ASSIGNEE_ID)
    );
  });
});

describe("assignedArtifactTreePath facets (ISS-10472)", () => {
  const PAGED = { limit: 50, offset: 0, search: "" } as const;

  function paramsOf(request: Parameters<typeof assignedArtifactTreePath>[1]) {
    return new URLSearchParams(
      assignedArtifactTreePath(ASSIGNEE_ID, request).split("?")[1]
    );
  }

  it("appends no facet params when none are selected", () => {
    const params = paramsOf({ ...PAGED });

    expect(params.has("status")).toBe(false);
    expect(params.has("priority")).toBe(false);
    expect(params.has("tagId")).toBe(false);
    expect(params.has("favoritesOnly")).toBe(false);
    expect(params.has("hideCompletedItems")).toBe(false);
    expect(params.has("dateField")).toBe(false);
  });

  it("repeats a multi-value facet once per value", () => {
    const params = paramsOf({
      ...PAGED,
      facets: {
        status: [IssueStatus.Todo, IssueStatus.Done],
        tagId: ["tag-a", "tag-b"],
      },
    });

    expect(params.getAll("status")).toEqual([
      IssueStatus.Todo,
      IssueStatus.Done,
    ]);
    expect(params.getAll("tagId")).toEqual(["tag-a", "tag-b"]);
  });

  it("sends an empty facet array as no occurrence at all", () => {
    const params = paramsOf({ ...PAGED, facets: { status: [] } });

    expect(params.has("status")).toBe(false);
  });

  it("omits a false boolean facet, which narrows nothing just as omission does", () => {
    const params = paramsOf({
      ...PAGED,
      facets: { favoritesOnly: false, hideCompletedItems: true },
    });

    expect(params.has("favoritesOnly")).toBe(false);
    expect(params.get("hideCompletedItems")).toBe("true");
  });

  it("sends the date window as ISO instants", () => {
    const params = paramsOf({
      ...PAGED,
      facets: {
        dateField: ArtifactDateField.UpdatedAt,
        dateFrom: new Date("2026-07-23T12:00:00.000Z"),
        dateTo: new Date("2026-10-21T12:00:00.000Z"),
      },
    });

    expect(params.get("dateField")).toBe(ArtifactDateField.UpdatedAt);
    expect(params.get("dateFrom")).toBe("2026-07-23T12:00:00.000Z");
    expect(params.get("dateTo")).toBe("2026-10-21T12:00:00.000Z");
  });

  it("sends no window at all when a bound is missing", () => {
    const params = paramsOf({
      ...PAGED,
      facets: {
        dateField: ArtifactDateField.UpdatedAt,
        dateFrom: new Date("2026-07-23T12:00:00.000Z"),
      },
    });

    expect(params.has("dateField")).toBe(false);
    expect(params.has("dateFrom")).toBe(false);
  });

  it("keys the cache on the facets, so one selection cannot serve another", () => {
    const base = assignedArtifactTreeKeys.page(ASSIGNEE_ID, { ...PAGED });
    const narrowed = assignedArtifactTreeKeys.page(ASSIGNEE_ID, {
      ...PAGED,
      facets: { status: [IssueStatus.Todo] },
    });

    expect(narrowed).not.toEqual(base);
  });

  it("sends the resolved ordering as sortBy and sortDir", () => {
    const params = paramsOf({
      ...PAGED,
      sort: {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Status,
      },
    });

    expect(params.get("sortBy")).toBe(AssignedTreeSortKey.Status);
    expect(params.get("sortDir")).toBe(AssignedTreeSortDirection.Desc);
  });

  it("sends neither param when no ordering was resolved", () => {
    const params = paramsOf({ ...PAGED });

    expect(params.has("sortBy")).toBe(false);
    expect(params.has("sortDir")).toBe(false);
  });

  it("keys the cache on the ordering, so one order cannot serve another", () => {
    const ascending = assignedArtifactTreeKeys.page(ASSIGNEE_ID, {
      ...PAGED,
      sort: {
        direction: AssignedTreeSortDirection.Asc,
        key: AssignedTreeSortKey.Title,
      },
    });
    const descending = assignedArtifactTreeKeys.page(ASSIGNEE_ID, {
      ...PAGED,
      sort: {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Title,
      },
    });

    expect(descending).not.toEqual(ascending);
  });
});

describe("assigned-tree tag-facet cap (marisolashgrove, PR #9091)", () => {
  const OVER_CAP = Array.from(
    { length: ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS + 7 },
    (_unused, index) =>
      `0a0a0a0a-0a0a-7a0a-8a0a-${String(index).padStart(12, "0")}`
  );

  beforeEach(() => {
    vi.clearAllMocks();
    mockApiClient.get.mockResolvedValue(makeTree());
  });

  it("sends no more tag values than the route accepts", async () => {
    const queryClient = createTestQueryClient();
    const { result } = renderHook(
      () =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          facets: { tagId: OVER_CAP },
          paging: { limit: 50, offset: 0 },
        }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    const requested = mockApiClient.get.mock.calls.at(-1)?.[0] as string;
    const sent = new URLSearchParams(requested.split("?")[1]).getAll("tagId");
    expect(sent).toHaveLength(ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS);
    expect(sent).toEqual(OVER_CAP.slice(0, ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS));
  });

  it("leaves a selection inside the cap whole", async () => {
    const inside = OVER_CAP.slice(0, 3);
    const queryClient = createTestQueryClient();
    const { result } = renderHook(
      () =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          facets: { tagId: inside },
          paging: { limit: 50, offset: 0 },
        }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    const requested = mockApiClient.get.mock.calls.at(-1)?.[0] as string;
    expect(
      new URLSearchParams(requested.split("?")[1]).getAll("tagId")
    ).toEqual(inside);
  });
});

describe("assigned-tree paged response shapes (ISS-10472)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function sectionPagedTree() {
    return {
      ...makeTree(makeNode(NODE_ID)),
      page: {
        limit: 50,
        ordering: ArtifactSectionOrdering.Vocabulary,
        rowsBefore: 0,
        sections: [{ continued: false, rootIds: [NODE_ID], total: 1 }],
        total: 1,
        totalPages: 1,
      },
    };
  }

  it("accepts a grouped page whose envelope omits the row offset", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(sectionPagedTree());

    const { result } = renderHook(
      () =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          grouping: {
            groupBy: ArtifactGroupByMode.Status,
            pageIndex: 0,
          },
          paging: { limit: 50, offset: 0 },
        }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.page?.sections).toHaveLength(1);
    expect(result.current.data?.page?.offset).toBeUndefined();
  });

  it("still accepts a row-paged page that sends the offset", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue({
      ...makeTree(makeNode(NODE_ID)),
      page: { limit: 50, offset: 50, total: 51 },
    });

    const { result } = renderHook(
      () =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          paging: { limit: 50, offset: 50 },
        }),
      { wrapper: createWrapperWithClient(queryClient) }
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.page?.offset).toBe(50);
  });

  it("sends facets on a grouped request, not only a row-paged one", () => {
    const params = new URLSearchParams(
      assignedArtifactTreePath(ASSIGNEE_ID, {
        facets: { status: [IssueStatus.Todo] },
        groupBy: ArtifactGroupByMode.Status,
        limit: 50,
        pageIndex: 2,
        search: "",
      }).split("?")[1]
    );

    expect(params.get("groupBy")).toBe(ArtifactGroupByMode.Status);
    expect(params.get("pageIndex")).toBe("2");
    expect(params.has("offset")).toBe(false);
    expect(params.getAll("status")).toEqual([IssueStatus.Todo]);
  });
});

describe("paged tree placeholder (ISS-10472)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function pagedTree(id: string, offset: number) {
    return {
      ...makeTree(makeNode(id)),
      page: { limit: 50, offset, total: 100 },
    };
  }

  const OTHER_NODE_ID = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";

  it("keeps the previous page mounted across a page turn", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(pagedTree(NODE_ID, 0));

    const { result, rerender } = renderHook(
      ({ offset }: { offset: number }) =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          paging: { limit: 50, offset },
        }),
      {
        initialProps: { offset: 0 },
        wrapper: createWrapperWithClient(queryClient),
      }
    );
    await waitFor(() => {
      expect(result.current.data?.page?.offset).toBe(0);
    });

    let release: (value: unknown) => void = () => undefined;
    mockApiClient.get.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    rerender({ offset: 50 });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.page?.offset).toBe(0);

    release(pagedTree(OTHER_NODE_ID, 50));
    await waitFor(() => {
      expect(result.current.data?.page?.offset).toBe(50);
    });
  });

  it("drops the previous page when the narrowing changes", async () => {
    const queryClient = createTestQueryClient();
    mockApiClient.get.mockResolvedValue(pagedTree(NODE_ID, 0));

    const { result, rerender } = renderHook(
      ({ search }: { search: string }) =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          paging: { limit: 50, offset: 0 },
          search,
        }),
      {
        initialProps: { search: "" },
        wrapper: createWrapperWithClient(queryClient),
      }
    );
    await waitFor(() => {
      expect(result.current.data?.page?.offset).toBe(0);
    });

    mockApiClient.get.mockReturnValue(new Promise(() => undefined));
    rerender({ search: "narrowed" });

    expect(result.current.data).toBeNull();
  });
});

describe("assigned-tree page turn placeholder (ISS-13467 DT-25)", () => {
  const PAGE_ONE_NODE = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
  const PAGE_TWO_NODE = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports the held previous page as placeholder data until the next page lands", async () => {
    let releasePageTwo: (tree: ProjectTreeResponse) => void = () => undefined;
    mockApiClient.get
      .mockResolvedValueOnce(makeTree(makeNode(PAGE_ONE_NODE)))
      .mockImplementationOnce(
        () =>
          new Promise<ProjectTreeResponse>((resolve) => {
            releasePageTwo = resolve;
          })
      );
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(
      ({ offset }: { offset: number }) =>
        useAssignedArtifactTree(ASSIGNEE_ID, {
          paging: { limit: 50, offset },
        }),
      {
        initialProps: { offset: 0 },
        wrapper: createWrapperWithClient(queryClient),
      }
    );

    await waitFor(() => {
      expect(result.current.data?.nodes[0]?.root.id).toBe(PAGE_ONE_NODE);
    });
    expect(result.current.isPlaceholderData).toBe(false);

    rerender({ offset: 50 });

    await waitFor(() => {
      expect(result.current.isPlaceholderData).toBe(true);
    });
    expect(result.current.data?.nodes[0]?.root.id).toBe(PAGE_ONE_NODE);

    releasePageTwo(makeTree(makeNode(PAGE_TWO_NODE)));

    await waitFor(() => {
      expect(result.current.data?.nodes[0]?.root.id).toBe(PAGE_TWO_NODE);
    });
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it("never reports placeholder data for an unpaged read", async () => {
    mockApiClient.get.mockResolvedValue(makeTree(makeNode(NODE_ID)));
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useAssignedArtifactTree(ASSIGNEE_ID), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await waitFor(() => {
      expect(result.current.data?.nodes[0]?.root.id).toBe(NODE_ID);
    });
    expect(result.current.isPlaceholderData).toBe(false);
  });
});
