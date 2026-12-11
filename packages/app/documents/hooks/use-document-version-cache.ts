"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

export function useSeedLatestDocumentBySlug() {
  const queryClient = useQueryClient();
  return useCallback(
    (slug: string, document: DocumentDetail) => {
      const source = queryClient.getQueryState<DocumentDetail>([
        ...documentKeys.bySlug(slug),
        document.version.version,
      ]);
      queryClient.setQueryData(documentKeys.bySlug(slug), document, {
        updatedAt: source?.dataUpdatedAt,
      });
      if (source?.isInvalidated) {
        queryClient.invalidateQueries({
          exact: true,
          queryKey: documentKeys.bySlug(slug),
          refetchType: "none",
        });
      }
    },
    [queryClient]
  );
}

export function useReadLatestKnownDocumentVersion() {
  const queryClient = useQueryClient();
  return useCallback(
    (slug: string) =>
      Math.max(
        0,
        ...queryClient
          .getQueriesData<DocumentDetail>({
            queryKey: documentKeys.bySlug(slug),
          })
          .map(([, document]) => document?.latestVersion ?? 0)
      ),
    [queryClient]
  );
}
