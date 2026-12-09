"use client";

import {
  PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE,
  type ProjectArtifactBoardFilters,
  type ProjectArtifactBoardGroup,
  type ProjectArtifactBoardLanePage,
  ProjectArtifactBoardPageError,
  type ProjectArtifactBoardPageResponse,
  type ProjectArtifactBoardSort,
  type ProjectArtifactBoardSortDirection,
  projectArtifactBoardPagePath,
  projectArtifactBoardPageResponseValidator,
} from "@repo/api/src/types/project-artifact-board-page";
import { ApiError } from "@repo/app/shared/api/api-error";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

export const projectArtifactBoardPageKeys = {
  all: ["project-artifact-board-page"] as const,
  project: (projectId: string) =>
    [...projectArtifactBoardPageKeys.all, projectId] as const,
  detail: (
    projectId: string,
    groupBy: ProjectArtifactBoardGroup,
    filters?: ProjectArtifactBoardFilters,
    sort?: ProjectArtifactBoardPageSort,
    groupFieldId?: string
  ) =>
    [
      ...projectArtifactBoardPageKeys.project(projectId),
      groupBy,
      filters ?? null,
      sort ?? null,
      ...(groupFieldId ? [groupFieldId] : []),
    ] as const,
};

type BoardCursor = string | null;

export type ProjectArtifactBoardPageSort = {
  by: ProjectArtifactBoardSort;
  direction: ProjectArtifactBoardSortDirection;
};

export function useProjectArtifactBoardPage(
  projectId: string,
  groupBy: ProjectArtifactBoardGroup,
  options?: {
    enabled?: boolean;
    filters?: ProjectArtifactBoardFilters;
    pageSize?: number;
    sort?: ProjectArtifactBoardPageSort;
    groupFieldId?: string;
  }
) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const filters = options?.filters;
  const sort = options?.sort;
  const groupFieldId = options?.groupFieldId;
  const queryKey = projectArtifactBoardPageKeys.detail(
    projectId,
    groupBy,
    filters,
    sort,
    groupFieldId
  );
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }: { pageParam: BoardCursor }) => {
      return apiClient
        .get<ProjectArtifactBoardPageResponse>(
          projectArtifactBoardPagePath(projectId, {
            ...(pageParam ? { cursor: pageParam } : {}),
            ...(filters ? { filters } : {}),
            ...(sort ? { sortBy: sort.by, sortDir: sort.direction } : {}),
            ...(groupFieldId ? { groupFieldId } : {}),
            groupBy,
            pageSize:
              options?.pageSize ?? PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE,
          })
        )
        .then((response) =>
          projectArtifactBoardPageResponseValidator.parse(response)
        );
    },
    enabled: options?.enabled ?? Boolean(projectId),
    getNextPageParam: (lastPage): BoardCursor => lastPage.nextCursor ?? null,
    initialPageParam: null as BoardCursor,
    select: (data) => mergeProjectArtifactBoardPages(data.pages),
    staleTime: 30_000,
  });
  const restartedError = useRef<Error | null>(null);
  useEffect(() => {
    const error = query.error;
    if (
      error instanceof ApiError &&
      error.code === ProjectArtifactBoardPageError.StaleRevision &&
      restartedError.current !== error
    ) {
      restartedError.current = error;
      queryClient.resetQueries({ exact: true, queryKey });
    }
  }, [query.error, queryClient, queryKey]);
  return query;
}

export function mergeProjectArtifactBoardPages(
  pages: readonly ProjectArtifactBoardPageResponse[]
) {
  const first = pages[0];
  const revision = first?.populationRevision ?? "";
  const laneById = new Map<string, ProjectArtifactBoardLanePage>();
  for (const page of pages) {
    if (page.populationRevision !== revision) {
      continue;
    }
    for (const lane of page.lanes) {
      const current = laneById.get(lane.id);
      laneById.set(lane.id, {
        ...lane,
        cards: dedupeCards([...(current?.cards ?? []), ...lane.cards]),
      });
    }
  }
  return {
    ...(first?.appliedGroupFieldId === undefined
      ? {}
      : { appliedGroupFieldId: first.appliedGroupFieldId }),
    ...(first?.lanePolicy ? { lanePolicy: first.lanePolicy } : {}),
    lanes: [...laneById.values()],
    populationRevision: revision,
    ...(first?.projectVersion ? { projectVersion: first.projectVersion } : {}),
    rootIds: [...new Set(pages.flatMap((page) => page.rootIds))],
  };
}

function dedupeCards(
  cards: readonly ProjectArtifactBoardLanePage["cards"][number][]
) {
  return [...new Map(cards.map((card) => [card.artifact.id, card])).values()];
}
