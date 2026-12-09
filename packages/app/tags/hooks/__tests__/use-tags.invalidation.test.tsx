import { TagEntityType } from "@repo/api/src/types/tag";
import type { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { agentSessionKeys } from "../../../agents/hooks/agent-session-keys";
import { branchRowQueryKeys } from "../../../branches/hooks/branch-query-keys";
import { documentKeys } from "../../../documents/hooks/document-keys";
import { projectTreeKeys } from "../../../projects/hooks/project-tree-keys";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "../../../shared/test-utils";
import {
  tagKeys,
  useApplyTag,
  useBatchApplyTag,
  useCreateTag,
  useRemoveTag,
  useUpdateTag,
} from "../use-tags";

const mockApiClient = {
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
};

vi.mock("../../../shared/api/use-api-client", () => ({
  useApiClient: () => mockApiClient,
}));

describe("use-tags invalidation refreshes the project-tree grid (FEA-2940)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("useApplyTag invalidates the project-tree query", async () => {
    mockApiClient.post.mockResolvedValueOnce({ applied: true });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityId: "doc-1",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: projectTreeKeys.all,
    });
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(sessionTagQueryKeys)
    );
  });

  test("useRemoveTag invalidates the project-tree query", async () => {
    mockApiClient.delete.mockResolvedValueOnce(undefined);
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useRemoveTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityId: "doc-1",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: projectTreeKeys.all,
    });
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(sessionTagQueryKeys)
    );
  });

  test("useBatchApplyTag invalidates every tag-bearing Branch query family", async () => {
    mockApiClient.post.mockResolvedValueOnce({ appliedCount: 2 });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useBatchApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityIds: ["branch-1", "branch-2"],
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(sessionTagQueryKeys)
    );
  });

  test("failed batch apply does not invalidate Branch queries", async () => {
    mockApiClient.post.mockRejectedValueOnce(new Error("batch failed"));
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useBatchApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityIds: ["branch-1"],
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: branchRowQueryKeys.lists,
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: branchRowQueryKeys.details,
    });
    for (const queryKey of sessionTagQueryKeys) {
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey });
    }
  });

  test("creating then applying a new tag invalidates the project-tree query", async () => {
    mockApiClient.post
      .mockResolvedValueOnce({ id: "tag-new", name: "new" })
      .mockResolvedValueOnce({ applied: true });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const applyHook = renderHook(() => useApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    const createHook = renderHook(() => useCreateTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });

    createHook.result.current.mutate(
      { name: "new" },
      {
        onSuccess: (created) =>
          applyHook.result.current.mutate({
            tagId: created.id,
            entityType: TagEntityType.Artifact,
            entityId: "doc-1",
          }),
      }
    );

    await waitFor(() => expect(applyHook.result.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: projectTreeKeys.all,
    });
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(invalidateSpy)).toEqual(
      expect.arrayContaining(sessionTagQueryKeys)
    );
  });
});

describe("use-tags mutations invalidate the ambient client AND an injected one (ISS-12452)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("useApplyTag invalidates the injected client's branch keys and the ambient client's families", async () => {
    mockApiClient.post.mockResolvedValueOnce({ applied: true });
    const ambientClient = createTestQueryClient();
    const injectedClient = createTestQueryClient();
    const ambientInvalidateSpy = vi.spyOn(ambientClient, "invalidateQueries");
    const injectedInvalidateSpy = vi.spyOn(injectedClient, "invalidateQueries");

    const { result } = renderHook(
      () => useApplyTag({ queryClient: injectedClient }),
      { wrapper: createWrapperWithClient(ambientClient) }
    );
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityId: "branch-1",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidatedQueryKeys(injectedInvalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(ambientInvalidateSpy)).toEqual(
      expect.arrayContaining(ambientOnlyTagQueryKeys)
    );
  });

  test("useRemoveTag invalidates the injected client's branch keys and the ambient client's families", async () => {
    mockApiClient.delete.mockResolvedValueOnce(undefined);
    const ambientClient = createTestQueryClient();
    const injectedClient = createTestQueryClient();
    const ambientInvalidateSpy = vi.spyOn(ambientClient, "invalidateQueries");
    const injectedInvalidateSpy = vi.spyOn(injectedClient, "invalidateQueries");

    const { result } = renderHook(
      () => useRemoveTag({ queryClient: injectedClient }),
      { wrapper: createWrapperWithClient(ambientClient) }
    );
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityId: "branch-1",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidatedQueryKeys(injectedInvalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
    expect(invalidatedQueryKeys(ambientInvalidateSpy)).toEqual(
      expect.arrayContaining(ambientOnlyTagQueryKeys)
    );
  });

  test("useUpdateTag invalidates the ambient client's tag list", async () => {
    mockApiClient.patch.mockResolvedValueOnce({ id: "tag-1", name: "renamed" });
    const ambientClient = createTestQueryClient();
    const injectedClient = createTestQueryClient();
    const ambientInvalidateSpy = vi.spyOn(ambientClient, "invalidateQueries");
    const injectedInvalidateSpy = vi.spyOn(injectedClient, "invalidateQueries");

    const { result } = renderHook(
      () => useUpdateTag({ queryClient: injectedClient }),
      { wrapper: createWrapperWithClient(ambientClient) }
    );
    result.current.mutate({ id: "tag-1", name: "renamed" });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidatedQueryKeys(ambientInvalidateSpy)).toEqual(
      expect.arrayContaining([tagKeys.lists(), ...ambientOnlyTagQueryKeys])
    );
    expect(invalidatedQueryKeys(injectedInvalidateSpy)).toEqual(
      expect.arrayContaining(branchTagQueryKeys)
    );
  });

  test("useApplyTag falls back to the ambient client when none is injected", async () => {
    mockApiClient.post.mockResolvedValueOnce({ applied: true });
    const ambientClient = createTestQueryClient();
    const ambientInvalidateSpy = vi.spyOn(ambientClient, "invalidateQueries");

    const { result } = renderHook(() => useApplyTag(), {
      wrapper: createWrapperWithClient(ambientClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityId: "session-1",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(ambientInvalidateSpy).toHaveBeenCalledWith({
      queryKey: branchRowQueryKeys.lists,
    });
  });
});

function invalidatedQueryKeys(invalidateSpy: {
  mock: { calls: Parameters<QueryClient["invalidateQueries"]>[] };
}) {
  return invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey);
}

const branchTagQueryKeys = [
  branchRowQueryKeys.lists,
  branchRowQueryKeys.details,
];

const sessionTagQueryKeys = [
  agentSessionKeys.lists(),
  agentSessionKeys.pageDataRoot(),
  agentSessionKeys.details(),
];

const ambientOnlyTagQueryKeys = [documentKeys.all, ...sessionTagQueryKeys];
