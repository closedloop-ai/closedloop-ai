"use client";

import type {
  BatchMoveArtifactsInput,
  BatchMoveArtifactsResult,
} from "@repo/api/src/types/artifact";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "./bulk-artifact-invalidation";

export function useBatchMoveArtifacts(
  extraQueryClients?: readonly QueryClient[]
) {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: BatchMoveArtifactsInput) =>
      apiClient.post<BatchMoveArtifactsResult>(
        "/artifact-links/batch-move",
        input
      ),

    onSuccess: (receipt) => {
      invalidateBatchMovedArtifacts(queryClient, extraQueryClients, [receipt]);
    },
  });
}

/** A completed move and its Undo refresh the same query families in each host. */
export async function invalidateBatchMovedArtifacts(
  queryClient: QueryClient,
  extraQueryClients: readonly QueryClient[] | undefined,
  receipts: readonly BatchMoveArtifactsResult[]
): Promise<void> {
  const receipt = bulkReceiptFromCommittedIds(
    receipts.flatMap(({ movedArtifacts }) => movedArtifacts.map(({ id }) => id))
  );
  const clients = new Set([queryClient, ...(extraQueryClients ?? [])]);
  await Promise.all(
    Array.from(clients, (client) =>
      invalidateForBulkArtifactMutation(client, receipt, { allLinkViews: true })
    )
  );
}
