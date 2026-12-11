import {
  LinkDirection,
  LinkQueryMode,
  LinkType,
} from "@repo/api/src/types/artifact";
import { type DocumentDetail, IssueStatus } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  artifactLinkKeys,
  useCreateArtifactLink,
  useDeleteArtifactLink,
  useResolvedArtifactLinks,
} from "@repo/app/documents/hooks/use-artifact-links";
import { useDocumentContent } from "@repo/app/documents/hooks/use-document-content";
import {
  useCreateDocumentVersion,
  useDocument,
  useDocumentBySlug,
  useDocuments,
  useDocumentsPage,
  useEnsureDocumentBySlug,
} from "@repo/app/documents/hooks/use-documents";
import { useDocumentsPageTurn } from "@repo/app/documents/hooks/use-documents-page-turn";
import { useDocumentsViewState } from "@repo/app/documents/hooks/use-documents-view-state";
import { useInlineEditMode } from "@repo/app/documents/hooks/use-inline-edit-mode";
import { useTableViewPagination } from "@repo/app/documents/hooks/use-table-view-pagination";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import {
  makeQueryClient,
  setQueryCacheScope,
} from "@repo/app/shared/query/query-client";
import {
  createMockDocument,
  makeArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import type { TiptapEditor } from "@repo/rich-text";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  stackRankEnabled: false,
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => mocks.apiClient,
}));

vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (orig) => ({
    ...(await orig<Record<string, unknown>>()),
    useFeatureFlagEnabled: () => mocks.stackRankEnabled,
  })
);

vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: (options: { defaultColumn: string | null }) => ({
    sortBy: options.defaultColumn,
    sortDir: "asc",
  }),
}));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    info: mocks.toastInfo,
    success: mocks.toastSuccess,
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stackRankEnabled = false;
  mocks.apiClient.get.mockResolvedValue([]);
  mocks.apiClient.post.mockResolvedValue({});
  mocks.apiClient.put.mockResolvedValue({});
  mocks.apiClient.delete.mockResolvedValue({ deleted: true });
});

describe("document query hooks", () => {
  test("a scheduled page read ignores a cache scope change before its frame", async () => {
    const params = { projectId: "project-1", limit: 10, offset: 0 };
    const queryClient = makeQueryClient();
    setQueryCacheScope(queryClient, "first");
    const { result } = renderHook(
      () => useDocumentsPageTurn(params, { enabled: true }),
      { wrapper: createWrapperWithClient(queryClient) }
    );
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    const scheduledRead = result.current.startRead;

    setQueryCacheScope(queryClient, "second");
    expect(scheduledRead({ ...params, offset: 10 })).toBeUndefined();
    expect(mocks.apiClient.get).toHaveBeenCalledTimes(1);
  });

  test("a fast failure on an early page read reaches the destination and retries once on request", async () => {
    const error = new Error("Requested page failed");
    const params = { projectId: "project-1", limit: 10 };
    const next = { ...params, offset: 10 };
    const path =
      "/documents?projectId=project-1&limit=10&offset=10&includeTotal=true";
    const document = createMockDocument({ id: "doc-2" });
    const queryClient = createTestQueryClient();
    const view = renderHook(
      ({ offset }) =>
        useDocumentsPageTurn({ ...params, offset }, { enabled: true }),
      {
        initialProps: { offset: 0 },
        wrapper: createWrapperWithClient(queryClient),
      }
    );
    await waitFor(() => expect(view.result.current.query.isSuccess).toBe(true));
    mocks.apiClient.get
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce([document]);
    await act(async () => view.result.current.startRead(next));

    expect(mocks.apiClient.get).toHaveBeenLastCalledWith(path);
    expect(view.result.current.query.isSuccess).toBe(true);

    view.rerender({ offset: 10 });
    await waitFor(() => expect(view.result.current.query.error).toBe(error));
    expect(
      mocks.apiClient.get.mock.calls.filter(([url]) => url === path)
    ).toHaveLength(1);

    await act(async () => view.result.current.query.refetch());
    await waitFor(() =>
      expect(view.result.current.query.data?.items).toEqual([document])
    );
    expect(
      mocks.apiClient.get.mock.calls.filter(([url]) => url === path)
    ).toHaveLength(2);
  });

  test("serializes defined list filters and normalizes legacy page responses", async () => {
    const document = createMockDocument({ id: "doc-1" });
    mocks.apiClient.get
      .mockResolvedValueOnce([document])
      .mockResolvedValueOnce([document]);
    const queryClient = createTestQueryClient();
    const wrapper = createWrapperWithClient(queryClient);

    const list = renderHook(
      () =>
        useDocuments({
          projectId: "project-1",
          limit: 10,
          offset: undefined,
        }),
      { wrapper }
    );
    await waitFor(() => expect(list.result.current.data).toEqual([document]));
    expect(mocks.apiClient.get).toHaveBeenNthCalledWith(
      1,
      "/documents?projectId=project-1&limit=10"
    );

    const page = renderHook(
      () => useDocumentsPage({ projectId: "project-1", limit: 10 }),
      { wrapper }
    );
    await waitFor(() =>
      expect(page.result.current.data).toMatchObject({
        items: [document],
        total: 1,
        hasMore: false,
      })
    );
    expect(mocks.apiClient.get).toHaveBeenNthCalledWith(
      2,
      "/documents?projectId=project-1&limit=10&includeTotal=true"
    );
  });

  test("emits a repeated status occurrence per value, and none for an empty set (ISS-6778)", async () => {
    const document = createMockDocument({ id: "doc-1" });
    mocks.apiClient.get.mockResolvedValue([document]);
    const wrapper = createWrapperWithClient(createTestQueryClient());

    const selected = renderHook(
      () =>
        useDocuments({
          status: [IssueStatus.Todo, IssueStatus.InProgress],
        }),
      { wrapper }
    );
    await waitFor(() =>
      expect(selected.result.current.data).toEqual([document])
    );
    expect(mocks.apiClient.get).toHaveBeenNthCalledWith(
      1,
      `/documents?status=${IssueStatus.Todo}&status=${IssueStatus.InProgress}`
    );

    const none = renderHook(() => useDocuments({ status: [] }), { wrapper });
    await waitFor(() => expect(none.result.current.data).toEqual([document]));
    expect(mocks.apiClient.get).toHaveBeenNthCalledWith(2, "/documents?");
  });

  test("uses latest and historical URLs while empty identifiers stay disabled", async () => {
    const detail = makeDocumentDetail("saved");
    mocks.apiClient.get.mockResolvedValue(detail);
    const wrapper = createWrapperWithClient(createTestQueryClient());

    const latest = renderHook(() => useDocument("doc-1"), { wrapper });
    const historical = renderHook(() => useDocument("doc-2", 3), { wrapper });
    const slug = renderHook(() => useDocumentBySlug("PRD-1", 2), { wrapper });
    renderHook(() => useDocument(null), { wrapper });
    renderHook(() => useDocumentBySlug(""), { wrapper });

    await waitFor(() => expect(latest.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(historical.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(slug.result.current.isSuccess).toBe(true));
    expect(mocks.apiClient.get).toHaveBeenCalledWith("/documents/doc-1");
    expect(mocks.apiClient.get).toHaveBeenCalledWith(
      "/documents/doc-2?version=3"
    );
    expect(mocks.apiClient.get).toHaveBeenCalledWith(
      "/documents/by-slug/PRD-1?version=2"
    );
    expect(mocks.apiClient.get).toHaveBeenCalledTimes(3);
  });

  test("ensures a by-slug version into the slug hook's cache, fetching only when missing", async () => {
    const detail = makeDocumentDetail("saved");
    mocks.apiClient.get.mockResolvedValue(detail);
    const wrapper = createWrapperWithClient(createTestQueryClient());
    const ensure = renderHook(() => useEnsureDocumentBySlug(), { wrapper });

    await expect(ensure.result.current("PRD-1", 2)).resolves.toBe(detail);
    const slug = renderHook(
      () => useDocumentBySlug("PRD-1", 2, { enabled: false }),
      { wrapper }
    );
    expect(slug.result.current.data).toBe(detail);
    await expect(ensure.result.current("PRD-1", 2)).resolves.toBe(detail);

    expect(mocks.apiClient.get.mock.calls).toEqual([
      ["/documents/by-slug/PRD-1?version=2"],
    ]);
  });

  test("creates versions with and without the optional room reset", async () => {
    const detail = makeDocumentDetail("published");
    mocks.apiClient.post.mockResolvedValue(detail);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useCreateDocumentVersion("doc-1"), {
      wrapper: createWrapperWithClient(queryClient),
    });

    await act(() => result.current.mutateAsync({ content: "first" }));
    await act(() =>
      result.current.mutateAsync({ content: "second", resetRoom: true })
    );
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      1,
      "/documents/doc-1/versions?",
      { content: "first" }
    );
    expect(mocks.apiClient.post).toHaveBeenNthCalledWith(
      2,
      "/documents/doc-1/versions?reset-room=true",
      { content: "second" }
    );
    const expectedInvalidations = [
      { queryKey: documentKeys.detail("doc-1") },
      { queryKey: documentKeys.bySlug(detail.slug) },
      { queryKey: documentKeys.versions("doc-1") },
      { queryKey: documentKeys.lists() },
      { queryKey: documentKeys.summaries() },
      { queryKey: projectTreeKeys.all },
    ];
    expect(invalidate.mock.calls.map(([options]) => options)).toEqual([
      ...expectedInvalidations,
      ...expectedInvalidations,
    ]);
  });
});

describe("artifact link hooks", () => {
  test("uses default and explicit resolved-link query parameters", async () => {
    mocks.apiClient.get.mockResolvedValue([]);
    const wrapper = createWrapperWithClient(createTestQueryClient());
    const defaults = renderHook(() => useResolvedArtifactLinks("feature-1"), {
      wrapper,
    });
    const explicit = renderHook(
      () =>
        useResolvedArtifactLinks("feature-2", {
          direction: LinkDirection.Source,
          linkType: LinkType.Blocks,
          mode: LinkQueryMode.Tree,
          maxDepth: 0,
        }),
      { wrapper }
    );
    renderHook(() => useResolvedArtifactLinks(""), { wrapper });

    await waitFor(() => expect(defaults.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(explicit.result.current.isSuccess).toBe(true));
    expect(mocks.apiClient.get).toHaveBeenCalledWith(
      "/artifact-links/resolved?artifactId=feature-1&direction=both&paginated=true"
    );
    expect(mocks.apiClient.get).toHaveBeenCalledWith(
      "/artifact-links/resolved?artifactId=feature-2&direction=source&linkType=BLOCKS&mode=tree&maxDepth=0&paginated=true"
    );
    expect(mocks.apiClient.get).toHaveBeenCalledTimes(2);
  });

  test("invalidates link, tree, board and document list caches after create and delete", async () => {
    mocks.apiClient.post.mockResolvedValue({ id: "link-1" });
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = createWrapperWithClient(queryClient);
    const create = renderHook(() => useCreateArtifactLink(), { wrapper });
    const remove = renderHook(() => useDeleteArtifactLink(), { wrapper });

    await act(() =>
      create.result.current.mutateAsync({
        sourceId: "feature-1",
        targetId: "doc-1",
        linkType: LinkType.Blocks,
      })
    );
    await act(() => remove.result.current.mutateAsync("link-1"));

    expect(mocks.apiClient.delete).toHaveBeenCalledWith(
      "/artifact-links/link-1"
    );
    expect(invalidate.mock.calls.map(([options]) => options)).toEqual([
      { queryKey: artifactLinkKeys.lists() },
      { queryKey: artifactLinkKeys.linkedBranches() },
      { queryKey: projectTreeKeys.all },
      { queryKey: documentKeys.lists() },
      { queryKey: artifactLinkKeys.all },
      { queryKey: projectTreeKeys.all },
      { queryKey: projectArtifactBoardPageKeys.all },
      { queryKey: documentKeys.lists() },
    ]);
  });
});

describe("document editing hooks", () => {
  test("does not publish unchanged content and publishes edits with a version callback", async () => {
    const initial = makeDocumentDetail("saved");
    const published = makeDocumentDetail("published");
    mocks.apiClient.post.mockResolvedValue(published);
    const onVersionCreated = vi.fn();
    const { result } = renderHook(
      () =>
        useDocumentContent({
          artifact: initial,
          isLatestVersion: true,
          onVersionCreated,
        }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );

    act(() => result.current.saveContent());
    expect(mocks.toastInfo).toHaveBeenCalledWith("No changes to publish");
    expect(mocks.apiClient.post).not.toHaveBeenCalled();

    act(() => result.current.updateContent("edited"));
    expect(result.current.hasUnsavedChanges).toBe(true);
    act(() => result.current.saveContent());
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalled());
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/documents/artifact-123/versions?reset-room=false",
      { content: "edited" }
    );
    expect(onVersionCreated).toHaveBeenCalledWith(published);
  });

  test("restores latest content through the live-draft reset and historical content as a new version", async () => {
    const artifact = makeDocumentDetail(null);
    mocks.apiClient.post.mockResolvedValue(artifact);
    const latest = renderHook(
      () => useDocumentContent({ artifact, isLatestVersion: true }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );
    act(() => latest.result.current.restoreVersion());
    await waitFor(() =>
      expect(mocks.apiClient.post).toHaveBeenCalledWith(
        "/documents/artifact-123/live-draft/reset",
        {}
      )
    );
    mocks.apiClient.post.mockClear();

    const historical = renderHook(
      () => useDocumentContent({ artifact, isLatestVersion: false }),
      { wrapper: createWrapperWithClient(createTestQueryClient()) }
    );
    act(() => historical.result.current.restoreVersion());
    await waitFor(() => expect(mocks.apiClient.post).toHaveBeenCalled());
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      "/documents/artifact-123/versions?reset-room=true",
      { content: "" }
    );
  });

  test("edit mode follows readOnly and never focuses a destroyed editor", () => {
    const destroyed = makeEditor(true);
    const readOnly = renderHook(() =>
      useInlineEditMode({
        readOnly: true,
        editor: destroyed,
        isEditorReady: true,
        focusOnOpen: true,
      })
    );
    expect(readOnly.result.current.isEditing).toBe(false);
    expect(destroyed.commands.focus).not.toHaveBeenCalled();

    const editable = renderHook(
      ({ editor }: { editor: TiptapEditor }) =>
        useInlineEditMode({
          readOnly: false,
          editor,
          isEditorReady: true,
          focusOnOpen: true,
        }),
      { initialProps: { editor: destroyed } }
    );
    expect(editable.result.current.isEditing).toBe(true);
    expect(destroyed.commands.focus).not.toHaveBeenCalled();

    const replacement = makeEditor();
    editable.rerender({ editor: replacement });
    editable.rerender({ editor: replacement });
    expect(replacement.commands.focus).toHaveBeenCalledExactlyOnceWith("end");
  });

  test("an editable version without focusOnOpen never takes focus", () => {
    const editor = makeEditor();
    const { result } = renderHook(() =>
      useInlineEditMode({ readOnly: false, editor, isEditorReady: true })
    );
    expect(result.current.isEditing).toBe(true);
    expect(editor.commands.focus).not.toHaveBeenCalled();
  });

  test("initial edit mode waits for the editor body to be ready before focusing", () => {
    const editor = makeEditor();
    const { rerender } = renderHook(
      ({ isEditorReady }: { isEditorReady: boolean }) =>
        useInlineEditMode({
          readOnly: false,
          editor,
          isEditorReady,
          focusOnOpen: true,
        }),
      { initialProps: { isEditorReady: false } }
    );
    rerender({ isEditorReady: false });
    expect(editor.commands.focus).not.toHaveBeenCalled();

    rerender({ isEditorReady: true });
    expect(editor.commands.focus).toHaveBeenCalledExactlyOnceWith("end");
  });
});

describe("documents view state and pagination", () => {
  test("no-op selection and merge transitions preserve state references", () => {
    const { result } = renderHook(() => useDocumentsViewState());
    const initial = result.current.state;
    act(() => result.current.actions.clearSelection());
    expect(result.current.state).toBe(initial);
    act(() => result.current.actions.pruneSelection(new Set(["missing"])));
    expect(result.current.state).toBe(initial);
    act(() => result.current.actions.clearMergeError());
    expect(result.current.state).toBe(initial);
    act(() => result.current.actions.requestBulkMove([]));
    expect(result.current.state).toBe(initial);
  });

  test("covers unchecked selection, explicit dialog state, and move cleanup", () => {
    const { result } = renderHook(() => useDocumentsViewState());
    act(() => {
      result.current.actions.changeSelection("a", true);
      result.current.actions.changeSelection("a", false);
      result.current.actions.setDeleteDialogOpen(true);
      result.current.actions.setDeletePending(true);
      result.current.actions.setMergeDialogOpen(true);
      result.current.actions.requestMove({ kind: "none" });
      result.current.actions.requestBulkMove([{ id: "doc-1" }]);
    });
    expect(result.current.state).toMatchObject({
      deleteDialogOpen: true,
      deletePending: true,
      mergeDialogOpen: true,
      moveEntity: null,
    });
    expect(result.current.state.selectedIds.size).toBe(0);
    expect(result.current.state.moveEntities).toEqual([{ id: "doc-1" }]);

    act(() => result.current.actions.closeBulkMoveDialog());
    expect(result.current.state.moveEntities).toEqual([]);
  });

  test("disabled pagination returns the original inputs without a false count", () => {
    const documents = [
      makeArtifact({ id: "one" }),
      makeArtifact({ id: "two" }),
    ];
    const { result } = renderHook(() =>
      useTableViewPagination({
        documents,
        treeData: undefined,
        filterCategory: "documents",
        isFilterActive: false,
        groupBy: GroupByMode.None,
        sortPersistenceKey: "coverage",
        enabled: false,
        pageSize: 0,
      })
    );

    expect(result.current).toMatchObject({
      page: 0,
      total: 0,
      totalPages: 1,
      from: 0,
      to: 0,
      pagedDocuments: documents,
      pagedTreeData: undefined,
    });
  });

  test("enabled pagination clamps a shrinking corpus and resets for filters", () => {
    mocks.stackRankEnabled = true;
    const documents = [
      makeArtifact({ id: "one", sortOrder: 1 }),
      makeArtifact({ id: "two", sortOrder: 2, title: "Two" }),
      makeArtifact({ id: "three", sortOrder: 3 }),
    ];
    const base = {
      treeData: undefined,
      filterCategory: "documents" as const,
      groupBy: GroupByMode.None,
      sortPersistenceKey: "coverage",
      pageSize: 1,
    };
    const keepTwo = (items: DocumentRowItem[]) =>
      items.filter((item) => item.data.id === "two");
    const { result, rerender } = renderHook(
      ({ rows, isFilterActive }) =>
        useTableViewPagination({
          ...base,
          applyProjectFilters: isFilterActive ? keepTwo : undefined,
          documents: rows,
          isFilterActive,
        }),
      { initialProps: { rows: documents, isFilterActive: false } }
    );
    expect(result.current).toMatchObject({
      page: 0,
      total: 3,
      totalPages: 3,
      from: 1,
      to: 1,
    });

    act(() => result.current.setPage(2));
    expect(result.current.page).toBe(2);
    rerender({ rows: documents.slice(0, 1), isFilterActive: false });
    expect(result.current.page).toBe(0);
    rerender({ rows: documents, isFilterActive: true });
    expect(result.current.page).toBe(0);
    expect(result.current.total).toBe(1);
  });
});

function makeDocumentDetail(content: string | null): DocumentDetail {
  return {
    ...createMockDocument({ id: "artifact-123", slug: "PRD-1" }),
    version: {
      id: "version-1",
      documentId: "artifact-123",
      version: 1,
      content,
      createdById: "user-1",
      createdAt: new Date("2026-08-20T00:00:00Z"),
    },
    latestVersionContent: content,
  };
}

function makeEditor(isDestroyed = false): TiptapEditor {
  return {
    isDestroyed,
    commands: { focus: vi.fn() },
  } as unknown as TiptapEditor;
}
