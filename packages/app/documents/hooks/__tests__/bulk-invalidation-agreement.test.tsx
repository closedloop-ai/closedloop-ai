import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ProjectArtifactBoardGroup } from "@repo/api/src/types/project-artifact-board-page";
import { TagEntityType } from "@repo/api/src/types/tag";
import { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { agentSessionKeys } from "../../../agents/hooks/agent-session-keys";
import { branchRowQueryKeys } from "../../../branches/hooks/branch-query-keys";
import { projectKeys } from "../../../projects/hooks/project-keys";
import { projectTreeKeys } from "../../../projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "../../../projects/hooks/use-project-artifact-board-page";
import { createDeferred } from "../../../shared/test-fixtures/deferred";
import { createWrapperWithClient } from "../../../shared/test-utils";
import { useBatchApplyTag } from "../../../tags/hooks/use-tags";
import { artifactFavoriteKeys } from "../artifact-favorite-keys";
import {
  invalidateDocumentCustomFieldWriteViewFamilies,
  invalidateForBulkArtifactMutation,
  invalidateTagWriteViewFamilies,
  refreshTagWriteViewFamilies,
} from "../bulk-artifact-invalidation";
import { documentKeys } from "../document-keys";
import { artifactLinkKeys } from "../use-artifact-links";
import { useBatchMoveArtifacts } from "../use-batch-move-artifacts";
import {
  useBatchDeleteDocuments,
  useBatchUpdatePriority,
  useBatchUpdateStatus,
} from "../use-documents";

const COMMITTED_ID = "doc-committed";
const REFUSED_ID = "doc-refused";
const SCOPE = "cloud";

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

const SURFACES: readonly (readonly [string, readonly unknown[]])[] = [
  ["list", documentKeys.list({ projectId: "p1" })],
  ["board", projectTreeKeys.detail("p1")],
  [
    "project board page",
    projectArtifactBoardPageKeys.detail("p1", ProjectArtifactBoardGroup.Status),
  ],
  ["detail", documentKeys.detail(COMMITTED_ID)],
  ["sessions list", agentSessionKeys.list(SCOPE, {})],
  ["branch list", [...branchRowQueryKeys.lists, SCOPE]],
  ["favorites summary", artifactFavoriteKeys.list()],
  ["project completion summary", projectKeys.list({ teamId: "t1" })],
  ["sessions analytics summary", agentSessionKeys.analytics(SCOPE, {})],
  ["sessions usage summary", agentSessionKeys.usage(SCOPE, {})],
];

function seededClient(): QueryClient {
  const queryClient = new QueryClient();
  for (const [, queryKey] of SURFACES) {
    queryClient.setQueryData(queryKey, []);
  }
  return queryClient;
}

function isInvalidated(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): boolean {
  return queryClient.getQueryState(queryKey)?.isInvalidated === true;
}

function seedResolvedLinkView(
  queryClient: QueryClient,
  artifactId: string
): readonly unknown[] {
  const queryKey = artifactLinkKeys.list({ artifactId, resolved: true });
  queryClient.setQueryData(queryKey, [
    { sourceId: artifactId, targetId: "other" },
  ]);
  return queryKey;
}

const SURFACES_A_TAG_WRITE_LEAVES_ALONE = [
  "favorites summary",
  "sessions analytics summary",
  "sessions usage summary",
];

function staleSurfaces(queryClient: QueryClient): string[] {
  return SURFACES.filter(
    ([, queryKey]) =>
      queryClient.getQueryState(queryKey)?.isInvalidated !== true
  ).map(([name]) => name);
}

describe("bulk artifact mutations invalidate every view of what committed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("ISS-13629 waits for bulk refresh without changing tag invalidation to an awaited operation", async () => {
    const queryClient = new QueryClient();
    const release = createDeferred<void>();
    const invalidate = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockImplementation((filters) =>
        filters?.queryKey === documentKeys.all
          ? release.promise
          : Promise.resolve()
      );
    const settled = vi.fn();
    try {
      expect(invalidateTagWriteViewFamilies(queryClient)).toBeUndefined();
      expect(invalidate).toHaveBeenCalled();

      const bulk = invalidateForBulkArtifactMutation(queryClient, {
        committedIds: [COMMITTED_ID],
      });
      bulk.then(settled);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(settled).not.toHaveBeenCalled();
      release.resolve();
      await bulk;
      expect(settled).toHaveBeenCalledOnce();
    } finally {
      release.resolve();
      invalidate.mockRestore();
    }
  });

  test("useBatchUpdateStatus leaves no surface serving its pre-mutation answer", async () => {
    mockApiClient.post.mockResolvedValueOnce(
      successfulBatchResponse([COMMITTED_ID])
    );
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchUpdateStatus(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      documentIds: [COMMITTED_ID],
      status: DocumentStatus.Approved,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual([]);
  });

  test("useBatchUpdatePriority leaves no surface serving its pre-mutation answer", async () => {
    mockApiClient.post.mockResolvedValueOnce(
      successfulBatchResponse([COMMITTED_ID])
    );
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchUpdatePriority(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      documentIds: [COMMITTED_ID],
      priority: Priority.High,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual([]);
  });

  test("useBatchDeleteDocuments refreshes on the deleted ids, not the requested ones", async () => {
    mockApiClient.post.mockResolvedValueOnce({
      deletedIds: [COMMITTED_ID],
      failedIds: [REFUSED_ID],
    });
    const queryClient = seededClient();
    const deletedLinkKey = seedResolvedLinkView(queryClient, COMMITTED_ID);
    const missingLinkKey = seedResolvedLinkView(queryClient, REFUSED_ID);

    const { result } = renderHook(() => useBatchDeleteDocuments(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate([COMMITTED_ID, REFUSED_ID]);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual([]);
    expect(isInvalidated(queryClient, deletedLinkKey)).toBe(true);
    expect(isInvalidated(queryClient, missingLinkKey)).toBe(true);
  });

  test("useBatchDeleteDocuments refreshes when every requested id was already gone", async () => {
    mockApiClient.post.mockResolvedValueOnce({
      deletedIds: [],
      failedIds: [REFUSED_ID],
    });
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchDeleteDocuments(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate([REFUSED_ID]);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual([]);
  });

  test("useBatchApplyTag refreshes every surface a tag write can move", async () => {
    mockApiClient.post.mockResolvedValueOnce({ appliedCount: 1 });
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityIds: [COMMITTED_ID],
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual(
      SURFACES_A_TAG_WRITE_LEAVES_ALONE
    );
  });

  test("ISS-14150 AC-5: a custom-field value write refreshes the Project Details board page", () => {
    const queryClient = seededClient();
    const boardPage = projectArtifactBoardPageKeys.detail(
      "p1",
      ProjectArtifactBoardGroup.Status
    );
    invalidateDocumentCustomFieldWriteViewFamilies(queryClient);
    expect(isInvalidated(queryClient, boardPage)).toBe(true);
  });

  test("a receipt that committed nothing invalidates nothing", async () => {
    mockApiClient.post.mockResolvedValueOnce({
      results: [
        batchItemFailed(REFUSED_ID, BatchItemFailureCode.ArtifactsNotFound),
      ],
    });
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchUpdateStatus(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      documentIds: [REFUSED_ID],
      status: DocumentStatus.Approved,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual(SURFACES.map(([name]) => name));
  });

  test("useBatchApplyTag still refreshes when the server wrote no rows", async () => {
    mockApiClient.post.mockResolvedValueOnce({ appliedCount: 0 });
    const queryClient = seededClient();

    const { result } = renderHook(() => useBatchApplyTag(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      tagId: "tag-1",
      entityType: TagEntityType.Artifact,
      entityIds: [COMMITTED_ID],
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual(
      SURFACES_A_TAG_WRITE_LEAVES_ALONE
    );
  });

  test("a lineage view of a committed artifact refreshes even with nothing cached in it", async () => {
    mockApiClient.post.mockResolvedValueOnce(
      successfulBatchResponse([COMMITTED_ID])
    );
    const queryClient = seededClient();
    const emptyLineageKey = artifactLinkKeys.list({
      artifactId: COMMITTED_ID,
      resolved: true,
    });
    queryClient.setQueryData(emptyLineageKey, []);

    const { result } = renderHook(() => useBatchUpdatePriority(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      documentIds: [COMMITTED_ID],
      priority: Priority.High,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(isInvalidated(queryClient, emptyLineageKey)).toBe(true);
  });

  test("useBatchUpdateStatus refreshes a lineage view the receipt does not name", async () => {
    mockApiClient.post.mockResolvedValueOnce(
      successfulBatchResponse([COMMITTED_ID])
    );
    const queryClient = seededClient();
    const dependentLinkKey = seedResolvedLinkView(queryClient, "doc-dependent");

    const { result } = renderHook(() => useBatchUpdateStatus(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      documentIds: [COMMITTED_ID],
      status: DocumentStatus.Approved,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(isInvalidated(queryClient, dependentLinkKey)).toBe(true);
  });

  test("useBatchMoveArtifacts drives the shared set from movedArtifacts", async () => {
    mockApiClient.post.mockResolvedValueOnce({
      movedArtifacts: [{ id: COMMITTED_ID, type: ArtifactType.Document }],
    });
    const queryClient = seededClient();
    const bystanderLinkKey = seedResolvedLinkView(queryClient, "doc-bystander");

    const { result } = renderHook(() => useBatchMoveArtifacts(), {
      wrapper: createWrapperWithClient(queryClient),
    });
    result.current.mutate({
      artifactId: COMMITTED_ID,
      includeDownstream: false,
      targetProjectId: "p2",
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(staleSurfaces(queryClient)).toEqual([]);
    expect(isInvalidated(queryClient, bystanderLinkKey)).toBe(true);
  });

  const TAG_WRITE_FAMILIES = 9;
  test("tag refreshes share one trailing generation per active generation", async () => {
    const queryClient = new QueryClient();
    const first = createDeferred<void>();
    const second = createDeferred<void>();
    const third = createDeferred<void>();
    const invalidate = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockImplementation(() => {
        const generation = Math.ceil(
          invalidate.mock.calls.length / TAG_WRITE_FAMILIES
        );
        return [first.promise, second.promise, third.promise][generation - 1];
      });

    const firstRefresh = refreshTagWriteViewFamilies(queryClient);
    const secondRefresh = refreshTagWriteViewFamilies(queryClient);
    const thirdRefresh = refreshTagWriteViewFamilies(queryClient);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledTimes(TAG_WRITE_FAMILIES)
    );

    first.resolve();
    await firstRefresh;
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledTimes(2 * TAG_WRITE_FAMILIES)
    );
    const fourthRefresh = refreshTagWriteViewFamilies(queryClient);
    second.resolve();
    await Promise.all([secondRefresh, thirdRefresh]);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledTimes(3 * TAG_WRITE_FAMILIES)
    );
    third.resolve();
    await fourthRefresh;
  });
});

function successfulBatchResponse(ids: readonly string[]) {
  return { results: ids.map(batchItemApplied) };
}
