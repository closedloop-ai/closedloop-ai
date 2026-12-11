"use client";

import type { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { ArtifactGroupByMode } from "@repo/api/src/types/artifact-group-by-mode";
import type { AssignedTreeSort } from "@repo/api/src/types/assigned-tree-sort";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { PriorityFilterValue } from "@repo/api/src/types/priority-filter";
import {
  ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM,
  ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS,
  ASSIGNED_ARTIFACT_TREE_PATH,
  AssignedArtifactTreeParam,
  type AssignedArtifactTreeResponse,
} from "@repo/api/src/types/project-tree";
import { isRecord } from "@repo/lib/harness/type-guards";
import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { z } from "zod";
import { useApiClient } from "../../shared/api/use-api-client";
import { projectTreeKeys } from "./project-tree-keys";

export const assignedArtifactTreeKeys = {
  all: [...projectTreeKeys.all, "assigned"] as const,
  detail: (assigneeId: string) =>
    [...assignedArtifactTreeKeys.all, assigneeId] as const,
  page: (assigneeId: string, request: AssignedTreePageRequest) =>
    [...assignedArtifactTreeKeys.detail(assigneeId), "page", request] as const,
};

export type AssignedTreeFacets = {
  status?: readonly ArtifactStatus[];
  priority?: readonly PriorityFilterValue[];
  tagId?: readonly string[];
  favoritesOnly?: boolean;
  hideCompletedItems?: boolean;
  dateField?: ArtifactDateField;
  dateFrom?: Date;
  dateTo?: Date;
};

type AssignedArtifactTreePagedOptions = {
  enabled?: boolean;
  paging: { limit: number; offset: number };
  facets?: AssignedTreeFacets;
  search?: string;
  grouping?: { groupBy: ArtifactGroupByMode; pageIndex: number };
  sort?: AssignedTreeSort;
};

type AssignedArtifactTreeUnpagedOptions = {
  enabled?: boolean;
  paging?: never;
  search?: never;
  grouping?: never;
  facets?: never;
  sort?: never;
};

type AssignedArtifactTreeOptions =
  | AssignedArtifactTreePagedOptions
  | AssignedArtifactTreeUnpagedOptions;

export type AssignedTreePageRequest = {
  limit: number;
  offset?: number;
  search: string;
  groupBy?: ArtifactGroupByMode;
  pageIndex?: number;
  facets?: AssignedTreeFacets;
  sort?: AssignedTreeSort;
};

const treeNodeSchema = z.looseObject({
  root: z.looseObject({ id: z.string() }),
  children: z.array(z.looseObject({ id: z.string() })),
});

const assignedArtifactTreeSchema = z.looseObject({
  nodes: z.array(treeNodeSchema),
  externalParents: z.array(z.looseObject({ childId: z.string() })),
  page: z
    .looseObject({
      offset: z.number().optional(),
      limit: z.number(),
      total: z.number(),
      totalPages: z.number().optional(),
      rowsBefore: z.number().optional(),
      ordering: z.string().optional(),
      sections: z
        .array(
          z.looseObject({
            rootIds: z.array(z.string()),
            total: z.number(),
            continued: z.boolean(),
          })
        )
        .optional(),
    })
    .optional(),
});

/**
 * Fetch one assignee's merged, org-scoped artifact tree in a SINGLE request
 * (FEA-1651, parent FEA-908; flagged by whitlockk in the PR #1077 review).
 *
 * The server resolves the anchors, walks the graph, and merges the result, so
 * this hook is one `useQuery` over `GET /artifacts/assigned-tree` however many
 * projects the assignee has work in.
 *
 * WHAT THE PAYLOAD CONTAINS — `AssignedArtifactTreeResponse` is the shape (the
 * project tree's, with each node's `tags`, ISS-14340), but it is a NARROWER
 * corpus than `GET /projects/:id/tree` returns for the same user, and
 * this is the line to read before treating the two as interchangeable. The
 * per-project read returns every artifact in a project; this endpoint returns
 * the artifacts assigned to the user, excluding sessions and branches
 * (ISS-12251 D-5, ISS-12463), plus each anchor's parent chain and its
 * descendants. Other people's unrelated artifacts in the same project are NOT
 * included.
 *
 * The response may also carry `truncation` when the server hit one of its
 * bounds; a tree WITHOUT that field is a claim of completeness, and consumers
 * must not present a truncated tree as a complete one.
 *
 * @param assigneeId - User whose work anchors the tree. A null or empty value
 *   disables the read (there is nothing to scope it to).
 * @param options.enabled - When false, no fetch is issued and `data` is null.
 *   Defaults to true. Used to defer the read until the consuming panel is
 *   actually visible (per `apps/app/AGENTS.md` on-mount fetch convention).
 */
export function useAssignedArtifactTree(
  assigneeId: string | null | undefined,
  options?: AssignedArtifactTreeOptions
): {
  data: AssignedArtifactTreeResponse | null;
  isLoading: boolean;
  isError: boolean;
  isPlaceholderData: boolean;
  refetch: () => void;
} {
  const apiClient = useApiClient();
  const enabled = options?.enabled !== false && Boolean(assigneeId);
  const resolvedAssigneeId = assigneeId ?? "";
  const paging = options?.paging;
  const grouping = options?.grouping;
  const search = options?.search?.trim() ?? "";
  const isGrouped =
    grouping !== undefined && grouping.groupBy !== ArtifactGroupByMode.None;
  const pageRequest: AssignedTreePageRequest | undefined = paging
    ? {
        limit: paging.limit,
        search,
        ...(options?.facets ? { facets: cappedFacets(options.facets) } : {}),
        ...(options?.sort ? { sort: options.sort } : {}),
        ...(isGrouped
          ? { groupBy: grouping.groupBy, pageIndex: grouping.pageIndex }
          : { offset: paging.offset }),
      }
    : undefined;

  const query = useQuery({
    queryKey: pageRequest
      ? assignedArtifactTreeKeys.page(resolvedAssigneeId, pageRequest)
      : assignedArtifactTreeKeys.detail(resolvedAssigneeId),
    queryFn: async () => {
      const response = await apiClient.get<AssignedArtifactTreeResponse>(
        assignedArtifactTreePath(resolvedAssigneeId, pageRequest)
      );
      assignedArtifactTreeSchema.parse(response);
      return response;
    },
    enabled,
    ...(pageRequest
      ? { placeholderData: keepSamePopulationPlaceholder(pageRequest) }
      : {}),
  });

  const { refetch } = query;
  const refetchTree = useCallback(() => {
    refetch().catch(() => {});
  }, [refetch]);

  return {
    data: enabled ? (query.data ?? null) : null,
    isLoading: enabled && query.isLoading,
    isError: enabled && query.isError,
    isPlaceholderData: enabled && query.isPlaceholderData,
    refetch: refetchTree,
  };
}

export function assignedArtifactTreePath(
  assigneeId: string,
  request?: AssignedTreePageRequest
): string {
  const params = new URLSearchParams({
    [ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM]: assigneeId,
  });
  if (request === undefined) {
    return `${ASSIGNED_ARTIFACT_TREE_PATH}?${params.toString()}`;
  }
  const term = request.search.trim();
  if (term) {
    params.set(AssignedArtifactTreeParam.Search, term);
  }
  params.set(AssignedArtifactTreeParam.Limit, String(request.limit));
  if (request.groupBy === undefined) {
    params.set(AssignedArtifactTreeParam.Offset, String(request.offset ?? 0));
  } else {
    params.set(AssignedArtifactTreeParam.GroupBy, request.groupBy);
    params.set(
      AssignedArtifactTreeParam.PageIndex,
      String(request.pageIndex ?? 0)
    );
  }
  if (request.sort) {
    params.set(AssignedArtifactTreeParam.SortBy, request.sort.key);
    params.set(AssignedArtifactTreeParam.SortDir, request.sort.direction);
  }
  appendFacetParams(params, request.facets);
  return `${ASSIGNED_ARTIFACT_TREE_PATH}?${params.toString()}`;
}

function appendFacetParams(
  params: URLSearchParams,
  facets: AssignedTreeFacets | undefined
): void {
  if (!facets) {
    return;
  }
  for (const status of facets.status ?? []) {
    params.append(AssignedArtifactTreeParam.Status, status);
  }
  for (const priority of facets.priority ?? []) {
    params.append(AssignedArtifactTreeParam.Priority, priority);
  }
  for (const tagId of facets.tagId ?? []) {
    params.append(AssignedArtifactTreeParam.TagId, tagId);
  }
  if (facets.favoritesOnly) {
    params.set(AssignedArtifactTreeParam.FavoritesOnly, "true");
  }
  if (facets.hideCompletedItems) {
    params.set(AssignedArtifactTreeParam.HideCompletedItems, "true");
  }
  if (facets.dateField && facets.dateFrom && facets.dateTo) {
    params.set(AssignedArtifactTreeParam.DateField, facets.dateField);
    params.set(
      AssignedArtifactTreeParam.DateFrom,
      facets.dateFrom.toISOString()
    );
    params.set(AssignedArtifactTreeParam.DateTo, facets.dateTo.toISOString());
  }
}

function keepSamePopulationPlaceholder(
  request: AssignedTreePageRequest
): (
  previous: AssignedArtifactTreeResponse | undefined,
  previousQuery: { queryKey: readonly unknown[] } | undefined
) => AssignedArtifactTreeResponse | undefined {
  return (previous, previousQuery) => {
    if (!previous) {
      return undefined;
    }
    const previousRequest = previousQuery?.queryKey.at(-1);
    if (!isRecord(previousRequest)) {
      return undefined;
    }
    const samePopulation =
      previousRequest.limit === request.limit &&
      previousRequest.search === request.search &&
      previousRequest.groupBy === request.groupBy &&
      JSON.stringify(previousRequest.facets ?? null) ===
        JSON.stringify(request.facets ?? null);
    return samePopulation ? previous : undefined;
  };
}

function cappedFacets(facets: AssignedTreeFacets): AssignedTreeFacets {
  const tagId = facets.tagId;
  if (!tagId || tagId.length <= ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS) {
    return facets;
  }
  return {
    ...facets,
    tagId: tagId.slice(0, ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS),
  };
}
