"use client";

import type {
  AttachmentDownloadResponse,
  AttachmentPurpose,
  CreateAttachmentResponse,
  FileAttachment,
  ResolvedInlineImage,
  ResolveInlineImagesResponse,
  SkippedInlineImage,
} from "@repo/api/src/types/attachment";
import {
  AttachmentPurposeSelector,
  AttachmentPurpose as AttachmentPurposeValues,
  buildInlineAttachmentRef,
  chunkInlineImageAttachmentIds,
} from "@repo/api/src/types/attachment";
import type { UseQueryResult } from "@tanstack/react-query";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { openDownloadUrl } from "../../shared/lib/open-download-url";
import {
  type MutationToastOptions,
  mutationToastMeta,
} from "../../shared/query/query-client";

const INLINE_IMAGE_UPLOAD_FAILED_MESSAGE =
  "Couldn't upload the image. Try again.";

export const attachmentKeys = {
  all: ["attachments"] as const,
  lists: () => [...attachmentKeys.all, "list"] as const,
  list: (documentId: string) =>
    [...attachmentKeys.lists(), documentId] as const,
  listByPurpose: (documentId: string, purpose: AttachmentPurposeSelector) =>
    [...attachmentKeys.list(documentId), purpose] as const,
  detail: (id: string) => [...attachmentKeys.all, "detail", id] as const,
};

export function attachmentsListQueryOptions(
  apiClient: ReturnType<typeof useApiClient>,
  documentId: string,
  purpose: AttachmentPurposeSelector
) {
  const query = new URLSearchParams({ purpose });
  return {
    queryKey: attachmentKeys.listByPurpose(documentId, purpose),
    queryFn: () =>
      apiClient.get<FileAttachment[]>(
        `/documents/${documentId}/attachments?${query.toString()}`
      ),
    enabled: !!documentId,
  };
}

export function useDocumentAttachments(
  documentId: string,
  options?: { enabled?: boolean }
) {
  const apiClient = useApiClient();

  return useQueries({
    queries: [
      {
        ...attachmentsListQueryOptions(
          apiClient,
          documentId,
          AttachmentPurposeSelector.Context
        ),
        enabled: !!documentId && (options?.enabled ?? true),
      },
      {
        ...attachmentsListQueryOptions(
          apiClient,
          documentId,
          AttachmentPurposeSelector.Inline
        ),
        enabled: !!documentId && (options?.enabled ?? true),
      },
    ],
    combine: combineAttachmentLegs,
  });
}

export function useRequestAttachmentUpload() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      documentId,
      filename,
      mimeType,
      purpose,
      sizeBytes,
    }: {
      documentId: string;
      filename: string;
      mimeType: string;
      purpose?: AttachmentPurpose;
      sizeBytes: number;
    }) =>
      apiClient.post<CreateAttachmentResponse>(
        `/documents/${documentId}/attachments`,
        { filename, mimeType, purpose, sizeBytes }
      ),
    onSuccess: (_, { documentId }) => {
      queryClient.invalidateQueries({
        queryKey: attachmentKeys.list(documentId),
      });
    },
  });
}

export function useResolveInlineImages(documentId: string) {
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: async (
      attachmentIds: string[]
    ): Promise<ResolveInlineImagesResponse> => {
      const chunks = chunkInlineImageAttachmentIds(attachmentIds);
      if (chunks.length === 0) {
        return { images: [], skipped: [] };
      }

      const settled = await Promise.allSettled(
        chunks.map((chunk) =>
          apiClient.post<ResolveInlineImagesResponse>(
            `/documents/${documentId}/attachments/resolve`,
            { attachmentIds: chunk }
          )
        )
      );

      const images: ResolvedInlineImage[] = [];
      const skipped: SkippedInlineImage[] = [];
      let fulfilledCount = 0;
      let firstRejectionReason: unknown;
      let hasRejection = false;
      for (const result of settled) {
        if (result.status === "fulfilled") {
          fulfilledCount += 1;
          images.push(...(result.value.images ?? []));
          skipped.push(...(result.value.skipped ?? []));
        } else if (!hasRejection) {
          hasRejection = true;
          firstRejectionReason = result.reason;
        }
      }

      if (fulfilledCount === 0 && hasRejection) {
        throw firstRejectionReason;
      }

      return { images, skipped };
    },
  });
}

export function useUploadInlineImage(documentId: string) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (file: File) => {
      const upload = await apiClient.post<CreateAttachmentResponse>(
        `/documents/${documentId}/attachments`,
        {
          filename: file.name,
          mimeType: file.type,
          purpose: AttachmentPurposeValues.Inline,
          sizeBytes: file.size,
        }
      );

      const cleanupCreatedAttachment = async () => {
        try {
          await apiClient.delete<{ deleted: true }>(
            `/documents/${documentId}/attachments/${upload.attachmentId}`
          );
        } catch {}
      };

      let response: Response;
      try {
        response = await globalThis.fetch(upload.uploadUrl, {
          body: file,
          headers: { "Content-Type": file.type },
          method: "PUT",
        });
      } catch {
        await cleanupCreatedAttachment();
        throw new Error(INLINE_IMAGE_UPLOAD_FAILED_MESSAGE);
      }

      if (!response.ok) {
        await cleanupCreatedAttachment();
        throw new Error(INLINE_IMAGE_UPLOAD_FAILED_MESSAGE);
      }

      return {
        attachmentId: upload.attachmentId,
        src: buildInlineAttachmentRef(upload.attachmentId),
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: attachmentKeys.list(documentId),
      });
    },
  });
}

export function useDeleteAttachment(
  documentId: string,
  options?: Readonly<MutationToastOptions>
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    meta: mutationToastMeta(options),
    mutationFn: (attachmentId: string) =>
      apiClient.delete<{ deleted: true }>(
        `/documents/${documentId}/attachments/${attachmentId}`
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: attachmentKeys.list(documentId),
      });
    },
  });
}

export function useDownloadAttachment() {
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: async ({
      documentId,
      attachmentId,
    }: {
      documentId: string;
      attachmentId: string;
    }) => {
      const { downloadUrl } = await apiClient.get<AttachmentDownloadResponse>(
        `/documents/${documentId}/attachments/${attachmentId}`
      );
      openDownloadUrl(downloadUrl);
    },
  });
}

function combineAttachmentLegs([context, inline]: [
  UseQueryResult<FileAttachment[]>,
  UseQueryResult<FileAttachment[]>,
]) {
  const contextRows = context.isError ? undefined : context.data;
  const inlineRows = inline.isError ? undefined : inline.data;
  return {
    data: contextRows ? mergeAttachments(contextRows, inlineRows) : [],
    isPending: context.isPending || inline.isPending,
    isError: context.isError || inline.isError,
  };
}

function mergeAttachments(
  context: FileAttachment[],
  inline: FileAttachment[] | undefined
): FileAttachment[] {
  return [...context, ...(inline ?? [])].sort((a, b) => {
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    return a.id < b.id ? -1 : 1;
  });
}
