import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import {
  PROJECT_TREE_CONTRACT_VERSION,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  type ProjectTreeDetailsResponse,
  type ProjectTreeResponse,
  type TreeNode,
} from "@repo/api/src/types/project-tree";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useProjectTreeRootPages,
  useProjectTreeWithDetails,
} from "../use-project-tree";

const mockApiClient = {
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const PROJECT_ID = "11111111-1111-7111-8111-111111111111";
const A_ID = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const C_ID = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

function createInspectableQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  });
}

function createWrapperWithClient(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function makeNode(id: string, name: string, sortOrder: number): TreeNode {
  const artifact: Artifact = {
    assignee: null,
    assigneeId: null,
    createdAt: new Date("2026-10-19T00:00:00.000Z"),
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name,
    organizationId: "22222222-2222-7222-8222-222222222222",
    priority: null,
    projectId: PROJECT_ID,
    slug: null,
    sortOrder,
    status: "BACKLOG",
    subtype: null,
    type: ArtifactType.Document,
    updatedAt: new Date("2026-10-19T00:00:00.000Z"),
  };
  return { root: artifact, children: [] };
}

function makeTree(...nodes: TreeNode[]): ProjectTreeResponse {
  return { nodes, externalParents: [] };
}

describe("project tree reads after a failed refetch (ISS-13741)", () => {
  beforeEach(() => {
    mockApiClient.get.mockReset();
  });

  const rootPagesFirst = (): ProjectTreeDetailsResponse => ({
    ...makeTree(makeNode(A_ID, "A", 1000)),
    hierarchy: {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
        mutationVersion: "version-4",
        rootPaging: true,
      },
      contractVersion: PROJECT_TREE_CONTRACT_VERSION,
      diagnostics: [],
      diagnosticsComplete: true,
      rootNextCursor: "root-cursor",
    },
  });

  it("keeps the detailed tree and reports no loading error when a refetch 500s", async () => {
    const wrapper = createWrapperWithClient(createInspectableQueryClient());
    const response = makeTree(makeNode(A_ID, "A", 1000));
    mockApiClient.get
      .mockResolvedValueOnce(response)
      .mockRejectedValueOnce(new Error("500"));
    const { result } = renderHook(() => useProjectTreeWithDetails(PROJECT_ID), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toEqual(response));
    expect([result.current.isError, result.current.isLoadingError]).toEqual([
      false,
      false,
    ]);

    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoadingError).toBe(false);
    expect(result.current.data).toEqual(response);
  });

  it("reports a loading error when the first detailed read fails", async () => {
    const wrapper = createWrapperWithClient(createInspectableQueryClient());
    mockApiClient.get.mockRejectedValueOnce(new Error("500"));
    const { result } = renderHook(() => useProjectTreeWithDetails(PROJECT_ID), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isLoadingError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("keeps root pages, reports no loading error, and still pages after a refetch 500s", async () => {
    const wrapper = createWrapperWithClient(createInspectableQueryClient());
    const secondPage = makeTree(makeNode(C_ID, "C", 1001));
    mockApiClient.get
      .mockResolvedValueOnce(rootPagesFirst())
      .mockRejectedValueOnce(new Error("500"))
      .mockResolvedValueOnce(secondPage);
    const { result } = renderHook(
      () => useProjectTreeRootPages(PROJECT_ID, { enabled: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data?.nodes).toHaveLength(1));
    expect([result.current.isError, result.current.isLoadingError]).toEqual([
      false,
      false,
    ]);

    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoadingError).toBe(false);
    expect(result.current.data?.nodes).toHaveLength(1);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.data?.nodes).toHaveLength(2));
  });

  it("keeps root pages through a failed next page and refetches that page on retry", async () => {
    const wrapper = createWrapperWithClient(createInspectableQueryClient());
    const secondPage = makeTree(makeNode(C_ID, "C", 1001));
    mockApiClient.get
      .mockResolvedValueOnce(rootPagesFirst())
      .mockRejectedValueOnce(new Error("500"))
      .mockResolvedValueOnce(secondPage);
    const { result } = renderHook(
      () => useProjectTreeRootPages(PROJECT_ID, { enabled: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.data?.nodes).toHaveLength(1));
    expect(result.current.isFetchNextPageError).toBe(false);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true));
    expect(result.current.isLoadingError).toBe(false);
    expect(result.current.data?.nodes).toHaveLength(1);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.data?.nodes).toHaveLength(2));
    expect(result.current.isFetchNextPageError).toBe(false);
    const [failedRead, retriedRead] = mockApiClient.get.mock.calls.slice(1);
    expect(failedRead?.[0]).toContain("rootCursor=root-cursor");
    expect(retriedRead?.[0]).toBe(failedRead?.[0]);
  });

  it("reports a loading error when the first root-page read fails", async () => {
    const wrapper = createWrapperWithClient(createInspectableQueryClient());
    mockApiClient.get.mockRejectedValueOnce(new Error("500"));
    const { result } = renderHook(
      () => useProjectTreeRootPages(PROJECT_ID, { enabled: true }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.isLoadingError).toBe(true));
  });
});
