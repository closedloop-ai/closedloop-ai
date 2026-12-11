"use client";

import { documentTypeInputSchema } from "@repo/api/src/types/document";
import {
  DOCUMENT_METRIC_TREND_DAYS,
  type DocumentListSummary,
} from "@repo/api/src/types/document-list-summary";
import type { DocumentSummaryParams } from "@repo/api/src/types/document-metric-scope";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useApiClient } from "../../shared/api/use-api-client";
import { readDocumentSummaryWithSubtypeUnion } from "../lib/document-union-read";
import { documentKeys } from "./document-keys";

export function useDocumentsSummary(
  searchParams: DocumentSummaryParams,
  options?: Omit<UseQueryOptions<DocumentListSummary>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: documentsSummaryQueryKey(searchParams),
    queryFn: () => {
      return readDocumentSummaryWithSubtypeUnion(
        apiClient,
        searchParams,
        (body) => documentListSummarySchema.parse(body)
      );
    },
    ...options,
  });
}

export function documentsSummaryQueryKey(
  searchParams: DocumentSummaryParams
): readonly unknown[] {
  return [...documentKeys.summaries(), searchParams] as const;
}

const documentListSummaryShape = {
  trendlines: z
    .object({
      startDate: z.iso.datetime(),
      endDate: z.iso.datetime(),
      total: z
        .array(z.number().int().nonnegative())
        .length(DOCUMENT_METRIC_TREND_DAYS),
      producedByAgentSessions: z
        .array(z.number().int().nonnegative())
        .length(DOCUMENT_METRIC_TREND_DAYS),
      updatedInWindow: z
        .array(z.number().int().nonnegative())
        .length(DOCUMENT_METRIC_TREND_DAYS),
    })
    .optional(),
  appliedArtifactIds: z.array(z.uuid()).optional(),
  appliedTypes: z.array(documentTypeInputSchema).optional(),
  total: z.number().int().nonnegative(),
  producedByAgentSessions: z.number().int().nonnegative(),
  updatedInWindow: z.number().int().nonnegative(),
  neverEdited: z.number().int().nonnegative(),
  windowDays: z.number().int().min(1),
} satisfies Record<keyof DocumentListSummary, z.ZodTypeAny>;

const documentListSummarySchema = z.object(documentListSummaryShape);
