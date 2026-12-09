"use client";

import type { ArtifactActivityFeedResult } from "@repo/api/src/types/artifact-activity-feed";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import {
  artifactActivityFeedPath,
  refreshArtifactActivityFeed,
} from "./use-artifact-activity-feed";
import { invalidateDocumentDetailCaches, useDocument } from "./use-documents";

export function useRefetchPublishedDocument(
  documentId: string,
  onRemoteVersionPublished: (updated: DocumentDetail) => void
): () => Promise<void> {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();
  const { refetch: refetchDocument } = useDocument(documentId, undefined, {
    enabled: false,
  });

  return useCallback(async () => {
    const result = await refetchDocument();
    if (!result.data) {
      return;
    }
    invalidateDocumentDetailCaches(queryClient, documentId, result.data.slug);
    refreshArtifactActivityFeed(queryClient, documentId, () =>
      apiClient.get<ArtifactActivityFeedResult>(
        artifactActivityFeedPath(documentId, null)
      )
    ).catch(() => undefined);
    onRemoteVersionPublished(result.data);
  }, [
    apiClient,
    documentId,
    onRemoteVersionPublished,
    queryClient,
    refetchDocument,
  ]);
}
