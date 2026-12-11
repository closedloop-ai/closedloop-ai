import {
  PROJECT_TREE_CONTRACT_VERSION,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  PROJECT_TREE_ROOT_CURSOR_PARAM,
} from "@repo/api/src/types/project-tree";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "../../../shared/test-utils";
import { useProjectTreeRootPages } from "../use-project-tree";
import { makeNode, makeTree, PROJECT_ID } from "./project-tree-fixtures";

const mockApiClient = { get: vi.fn() };
vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

const A_ID = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const B_ID = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";

describe("Project Detail continuous root pages", () => {
  it("restarts a stale continuous cursor when the user retries", async () => {
    const wrapper = createWrapperWithClient(createTestQueryClient());
    const hierarchy = {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
        mutationVersion: "version-4",
        rootPaging: true,
      },
      contractVersion: PROJECT_TREE_CONTRACT_VERSION,
      diagnostics: [],
      diagnosticsComplete: false,
    };
    mockApiClient.get
      .mockResolvedValueOnce({
        ...makeTree(makeNode(A_ID, "Original first root", 1)),
        hierarchy: { ...hierarchy, rootNextCursor: "stale" },
      })
      .mockRejectedValueOnce(new ApiError("Stale cursor", 409))
      .mockResolvedValueOnce({
        ...makeTree(makeNode(B_ID, "New first root", 1)),
        hierarchy: { ...hierarchy, rootNextCursor: "current" },
      });
    const { result } = renderHook(
      () => useProjectTreeRootPages(PROJECT_ID, { scrollScope: "typed-list" }),
      { wrapper }
    );
    await waitFor(() =>
      expect(result.current.data?.nodes[0]?.root.id).toBe(A_ID)
    );

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.isFetchNextPageError).toBe(true));
    expect(result.current.data?.nodes[0]?.root.id).toBe(A_ID);
    expect(mockApiClient.get.mock.calls[1]?.[0]).toContain(
      `${PROJECT_TREE_ROOT_CURSOR_PARAM}=stale`
    );
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.data?.nodes[0]?.root.id).toBe(B_ID)
    );
    expect(mockApiClient.get.mock.calls[2]?.[0]).toBe(
      mockApiClient.get.mock.calls[0]?.[0]
    );
    expect(result.current.data?.hierarchy?.rootNextCursor).toBe("current");
  });
});
