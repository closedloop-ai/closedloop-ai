"use client";

import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import {
  BATCH_ITEM_APPLIED_STATUS,
  type BatchMutationResponse,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import type {
  CreateDocumentInput,
  Document,
  DocumentDetail,
  DocumentListPage,
  DocumentListPageParams,
  DocumentWithProject,
  FindDocumentsOptions,
  MergeDocumentsInput,
  UpdateDocumentInput,
} from "@repo/api/src/types/document";
import { LONG_RUNNING_API_TIMEOUT_MS } from "@repo/api/src/types/long-running-api-timeout";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  type BatchUpdatePriorityInput,
  type BatchUpdateStatusInput,
  withBatchExpectedPriorityGuard,
  withBatchExpectedStatusGuard,
  withExpectedValueGuards,
} from "@repo/app/documents/hooks/expected-value-guards";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import type { ApiClient } from "@repo/app/shared/api/create-api-client";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  type MutationToastOptions,
  mutationToastMeta,
  toastMutationError,
} from "@repo/app/shared/query/query-client";
import {
  type QueryClient,
  queryOptions,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  readDocumentPageWithSubtypeUnion,
  readDocumentsWithSubtypeUnion,
} from "../lib/document-union-read";
import {
  artifactActivityFeedPath,
  refreshArtifactActivityFeed,
} from "./use-artifact-activity-feed";
import { invalidateArtifactLinkQueries } from "./use-artifact-links";

export function useDocuments(
  searchParams: FindDocumentsOptions,
  options?: Omit<UseQueryOptions<DocumentWithProject[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: documentKeys.list(searchParams),
    queryFn: () => readDocumentsWithSubtypeUnion(apiClient, searchParams),
    ...options,
  });
}

export function useDocumentsByProject(
  projectId: string,
  options?: Omit<UseQueryOptions<DocumentWithProject[]>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: documentKeys.list({ projectId }),
    queryFn: () => {
      const params = new URLSearchParams();
      params.set("projectId", projectId);
      return apiClient.get<DocumentWithProject[]>(
        `/documents?${params.toString()}`
      );
    },
    ...options,
  });
}

export function useDocument(
  id: string | null,
  version?: number,
  options?: Omit<UseQueryOptions<DocumentDetail>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: version
      ? documentKeys.version(id!, version)
      : documentKeys.detail(id!),
    queryFn: () => {
      const versionParam = version ? `?version=${version}` : "";
      return apiClient.get<DocumentDetail>(`/documents/${id}${versionParam}`);
    },
    enabled: !!id,
    ...options,
  });
}

export function useDocumentBySlug(
  slug: string,
  version?: number,
  options?: Omit<UseQueryOptions<DocumentDetail>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    ...documentBySlugQueryOptions(apiClient, slug, version),
    enabled: !!slug,
    ...options,
  });
}

export function useCreateDocument(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (input: CreateDocumentInput) =>
      apiClient.post<Document>("/documents", input),
    onSuccess: (_, input) => {
      invalidateArtifactCaches(queryClient, { projectId: input.projectId });
    },
  });
}

export function useUpdateDocument() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: UpdateDocumentMutationInput) => {
      const {
        id,
        recoverableErrorOwner: _recoverableErrorOwner,
        ...body
      } = input;
      return apiClient.put<Document>(
        `/documents/${id}`,
        withExpectedValueGuards(queryClient, id, body)
      );
    },
    onError: (error, input) => {
      if (input.recoverableErrorOwner?.() !== true) {
        toastMutationError(error);
      }
    },
    onSettled: (data, _error, input) => {
      queryClient.invalidateQueries({
        queryKey: documentKeys.detail(input.id),
      });
      queryClient.invalidateQueries({
        queryKey: data
          ? documentKeys.bySlug(data.slug)
          : documentKeys.bySlugs(),
      });
      invalidateArtifactCaches(queryClient, { artifactId: input.id });
      if (data) {
        refreshArtifactActivityFeed(queryClient, input.id, () =>
          apiClient.get<ArtifactActivityFeedResult>(
            artifactActivityFeedPath(input.id, null)
          )
        ).catch(() => undefined);
      }
    },
  });
}

export function useDeleteDocument(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (id: string) =>
      apiClient.delete<{ deleted: true }>(`/documents/${id}`),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: documentKeys.all });
      invalidateArtifactCaches(queryClient, { artifactId: id });
    },
  });
}

export function invalidateDocumentDetailCaches(
  queryClient: QueryClient,
  documentId: string,
  slug: string
) {
  queryClient.invalidateQueries({ queryKey: documentKeys.detail(documentId) });
  queryClient.invalidateQueries({ queryKey: documentKeys.bySlug(slug) });
  queryClient.invalidateQueries({
    queryKey: documentKeys.versions(documentId),
  });
  queryClient.invalidateQueries({ queryKey: documentKeys.lists() });
  queryClient.invalidateQueries({ queryKey: documentKeys.summaries() });
  queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });
}

export function useCreateDocumentVersion(documentId: string) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({
      content,
      resetRoom,
    }: {
      content: string;
      resetRoom?: boolean;
    }) => {
      const params = new URLSearchParams();
      if (resetRoom !== undefined) {
        params.set("reset-room", resetRoom.toString());
      }
      return apiClient.post<DocumentDetail>(
        `/documents/${documentId}/versions?${params.toString()}`,
        {
          content,
        }
      );
    },
    onSuccess: (result) => {
      invalidateDocumentDetailCaches(queryClient, documentId, result.slug);
      refreshArtifactActivityFeed(queryClient, documentId, () =>
        apiClient.get<ArtifactActivityFeedResult>(
          artifactActivityFeedPath(documentId, null)
        )
      ).catch(() => undefined);
    },
  });
}

export function useBatchUpdateStatus(options?: Readonly<MutationToastOptions>) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (input: BatchUpdateStatusInput) =>
      apiClient.post<BatchMutationResponse>(
        `${BatchMutationRoute.DocumentsUpdateStatus}/v2`,
        withBatchExpectedStatusGuard(queryClient, input)
      ),
    onSuccess: (response) => {
      return invalidateForBulkArtifactMutation(
        queryClient,
        bulkReceiptFromCommittedIds(appliedBatchIds(response)),
        { allLinkViews: true }
      );
    },
  });
}

export function useBatchUpdatePriority(
  options?: Readonly<MutationToastOptions>
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (input: BatchUpdatePriorityInput) =>
      apiClient.post<BatchMutationResponse>(
        `${BatchMutationRoute.DocumentsUpdatePriority}/v2`,
        withBatchExpectedPriorityGuard(queryClient, input)
      ),
    onSuccess: (response) => {
      return invalidateForBulkArtifactMutation(
        queryClient,
        bulkReceiptFromCommittedIds(appliedBatchIds(response))
      );
    },
  });
}

export function useBatchDeleteDocuments() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (documentIds: string[]) =>
      apiClient.post<{ deletedIds: string[]; failedIds: string[] }>(
        "/documents/batch-delete",
        { documentIds }
      ),
    onSuccess: ({ deletedIds, failedIds }) => {
      invalidateForBulkArtifactMutation(
        queryClient,
        bulkReceiptFromCommittedIds([...deletedIds, ...failedIds])
      );
    },
  });
}

export function useMergeDocuments() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: ({
      primaryDocumentId,
      secondaryDocumentId,
    }: MergeDocumentsInput) =>
      apiClient.post<Document>(
        "/documents/merge",
        {
          primaryDocumentId,
          secondaryDocumentId,
        },
        { timeoutMs: LONG_RUNNING_API_TIMEOUT_MS }
      ),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: documentKeys.all });
      invalidateArtifactCaches(queryClient, { artifactId: data.id });
    },
  });
}

export function invalidateArtifactCaches(
  queryClient: QueryClient,
  { artifactId, projectId }: { artifactId?: string; projectId?: string | null }
): void {
  queryClient.invalidateQueries({ queryKey: documentKeys.lists() });
  queryClient.invalidateQueries({ queryKey: documentKeys.summaries() });
  queryClient.invalidateQueries({ queryKey: projectKeys.all });
  if (artifactId) {
    invalidateArtifactLinkQueries(queryClient, artifactId);
    queryClient.invalidateQueries({
      queryKey: projectArtifactBoardPageKeys.all,
    });
  } else if (projectId) {
    queryClient.invalidateQueries({
      queryKey: projectTreeKeys.detail(projectId),
    });
    queryClient.invalidateQueries({
      queryKey: projectArtifactBoardPageKeys.project(projectId),
    });
  } else {
    queryClient.invalidateQueries({ queryKey: projectTreeKeys.all });
    queryClient.invalidateQueries({
      queryKey: projectArtifactBoardPageKeys.all,
    });
  }
}

export function useDocumentsPage(
  searchParams: FindDocumentsOptions,
  options?: DocumentsPageOptions
) {
  return useQuery(
    documentsPageQueryOptions(useApiClient(), searchParams, options)
  );
}

function buildDocumentsPageParams(
  searchParams: FindDocumentsOptions
): DocumentListPageParams {
  return { ...searchParams, includeTotal: true };
}

export function documentsPageQueryKey(searchParams: FindDocumentsOptions) {
  return documentKeys.list(buildDocumentsPageParams(searchParams));
}

export function useEnsureDocumentBySlug() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  return (slug: string, version?: number) =>
    queryClient.ensureQueryData(
      documentBySlugQueryOptions(apiClient, slug, version)
    );
}

function documentBySlugQueryOptions(
  apiClient: ApiClient,
  slug: string,
  version?: number
) {
  return queryOptions<DocumentDetail>({
    queryKey: version
      ? [...documentKeys.bySlug(slug), version]
      : documentKeys.bySlug(slug),
    queryFn: () => {
      const versionParam = version ? `?version=${version}` : "";
      return apiClient.get<DocumentDetail>(
        `/documents/by-slug/${slug}${versionParam}`
      );
    },
  });
}

type UpdateDocumentMutationInput = UpdateDocumentInput & {
  recoverableErrorOwner?: () => boolean;
};

function appliedBatchIds(response: BatchMutationResponse): string[] {
  return response.results.flatMap((result) =>
    result.status === BATCH_ITEM_APPLIED_STATUS ? [result.id] : []
  );
}

export type DocumentsPageOptions = Omit<
  UseQueryOptions<DocumentListPage>,
  "queryKey" | "queryFn"
>;

export function documentsPageQueryOptions(
  apiClient: ApiClient,
  searchParams: FindDocumentsOptions,
  options?: DocumentsPageOptions
): DocumentsPageOptions & {
  queryKey: ReturnType<typeof documentsPageQueryKey>;
  queryFn: () => Promise<DocumentListPage>;
} {
  return {
    queryKey: documentsPageQueryKey(searchParams),
    queryFn: () => readDocumentPageWithSubtypeUnion(apiClient, searchParams),
    ...options,
  };
}
