"use client";

import {
  type DocumentCost,
  type DocumentCostScope,
  type DocumentCostsResponse,
  type DocumentCostWindow,
  documentCostsResponseSchema,
} from "@repo/api/src/types/document-costs";
import { useQuery } from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { documentKeys } from "./document-keys";

export function useDocumentsCosts(
  window: DocumentCostWindow,
  options?: { enabled?: boolean },
  scope?: DocumentCostScope
) {
  const apiClient = useApiClient();
  return useQuery({
    queryKey: [...documentKeys.summaries(), "costs", window, scope],
    enabled: options?.enabled,
    queryFn: async (): Promise<DocumentsCosts> =>
      documentCostsResponseSchema.parse(
        await apiClient.post<unknown>("/documents/costs", {
          artifactIds: [],
          scope,
          ...window,
        })
      ),
  });
}

export type DocumentsCosts = {
  artifacts: DocumentCost[];
} & Pick<
  DocumentCostsResponse,
  | "totalEstimatedCost"
  | "medianEstimatedCost"
  | "measuredSubsetTotalEstimatedCost"
  | "measuredSubsetMedianEstimatedCost"
  | "coverage"
  | "trendlines"
>;
