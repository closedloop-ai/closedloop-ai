"use client";

import type { ArtifactListProps } from "@repo/app/artifacts/components/artifact-list";
import type { useFavoriteArtifacts } from "@repo/app/documents/hooks/use-artifact-favorites";
import type { ArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { useCurrentUser } from "@repo/app/users/hooks/use-users";

export function useArtifactListPopulationRead<GroupRequest>({
  controller,
  favoritesRead,
  props,
  userRead,
}: {
  controller: ArtifactListShellController;
  favoritesRead: ReturnType<typeof useFavoriteArtifacts>;
  props: ArtifactListProps<GroupRequest>;
  userRead: ReturnType<typeof useCurrentUser>;
}) {
  const source = props.pagedSource?.rows ?? props.documents;
  return {
    source,
    read: documentPrototypeReadWithDependencies(
      props,
      controller.filters,
      userRead,
      favoritesRead,
      source.length
    ),
  };
}

function documentPrototypeReadWithDependencies(
  documentRead: Pick<
    ArtifactListProps,
    "isLoading" | "isFetching" | "isError" | "refetch"
  >,
  filters: ArtifactFilters,
  userRead: ReturnType<typeof useCurrentUser>,
  favoritesRead: ReturnType<typeof useFavoriteArtifacts>,
  rowCount: number
) {
  const dependencies: (typeof userRead | typeof favoritesRead)[] = [];
  if (filters.favoritesOnly) {
    dependencies.push(favoritesRead);
  }
  if (filters.mineOnly) {
    dependencies.push(userRead);
  }
  return {
    isLoading:
      documentRead.isLoading || dependencies.some((query) => query.isPending),
    isFetching:
      documentRead.isFetching || dependencies.some((query) => query.isFetching),
    isError:
      documentRead.isError || dependencies.some((query) => query.isError),
    rowCount: dependencies.some(
      (query) => query.isError && query.data === undefined
    )
      ? 0
      : rowCount,
    refetch: () => {
      documentRead.refetch();
      for (const query of dependencies) {
        query.refetch();
      }
    },
  };
}
