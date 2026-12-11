"use client";

import type {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import type {
  DocumentTypeInput,
  DocumentWithProject,
  FindDocumentsOptions,
} from "@repo/api/src/types/document";
import { useDocumentsPage } from "@repo/app/documents/hooks/use-documents";
import { useMemo } from "react";
import type { DocumentListFacetParams } from "../lib/flat-tab-facet-params";
import type { ServerPageSection } from "./use-my-tasks-server-page";

type MyTasksFlatSourceParams = {
  assigneeId: string | null;
  isActiveSource: boolean;
  subtypes: readonly [DocumentTypeInput, ...DocumentTypeInput[]] | null;
  isFacetFlagReady: boolean;
  facets: DocumentListFacetParams;
  recency: Pick<
    FindDocumentsOptions,
    "recencyDays" | "includeArchivedProjects"
  >;
  search: string;
  sort?: AssignedTreeSort;
  paging: { limit: number; offset: number };
  grouping?: {
    groupBy: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
    pageIndex: number;
  };
};

export type MyTasksFlatSource = {
  rows: DocumentWithProject[];
  total: number | null;
  sections: ServerPageSection[] | null;
  totalPages: number | null;
  rowsBefore: number | null;
  rowOffset: number | null;
  pageSize: number | null;
  ordering: ArtifactSectionOrdering | null;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
};

export function useMyTasksFlatSource({
  assigneeId,
  facets,
  grouping,
  isActiveSource,
  isFacetFlagReady,
  paging,
  recency,
  search,
  sort,
  subtypes,
}: MyTasksFlatSourceParams): MyTasksFlatSource {
  const params = useMemo<FindDocumentsOptions>(
    () => ({
      ...recency,
      ...facets,
      ...(assigneeId ? { assigneeId } : {}),
      ...(subtypes ? { types: subtypes } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(sort ? { sort } : {}),
      ...(grouping
        ? {
            groupBy: grouping.groupBy,
            limit: paging.limit,
            pageIndex: grouping.pageIndex,
          }
        : { limit: paging.limit, offset: paging.offset }),
    }),
    [assigneeId, facets, grouping, paging, recency, search, sort, subtypes]
  );

  const page = useDocumentsPage(params, {
    enabled:
      isActiveSource && isFacetFlagReady && !!assigneeId && subtypes !== null,
  });

  const data = page.data;
  return {
    isError: page.isError,
    isLoading: page.isLoading,
    ordering: data?.ordering ?? null,
    pageSize: data?.limit ?? null,
    refetch: page.refetch,
    rowOffset: data === undefined ? null : data.offset,
    rowsBefore: data?.rowsBefore ?? null,
    rows: data?.items ?? NO_ROWS,
    sections:
      data?.sections?.map((section) => ({
        continued: section.continued,
        ids: section.documentIds,
        total: section.total,
      })) ?? null,
    total: data?.total ?? null,
    totalPages: data?.totalPages ?? null,
  };
}

const NO_ROWS: DocumentWithProject[] = [];
