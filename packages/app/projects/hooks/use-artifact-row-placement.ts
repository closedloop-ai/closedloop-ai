"use client";

import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
  type ProjectArtifactPlacementStateResponse,
} from "@repo/api/src/types/project-artifact-placement";
import {
  cachedProjectTreeForNest,
  type ProjectTreeReader,
  settleProjectTreeNestRead,
  startProjectTreeNestRead,
} from "@repo/app/projects/hooks/project-tree-nest-read";
import {
  cachedArtifactPlacementVersion,
  type PlacementStateReader,
  readArtifactPlacementCapability,
  settleArtifactPlacementState,
  useArtifactPlacement,
  useArtifactPlacementPermission,
} from "@repo/app/projects/hooks/use-artifact-placement";
import {
  canNestInProjectTree,
  nestLastPlacementInTree,
} from "@repo/app/projects/lib/project-tree-nest-check";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import { BULK_NEST_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  confirmMixedRowDrop,
  type MixedRowDropSelection,
} from "@repo/app/shared/bulk-actions/mixed-drop";
import type { ArtifactHierarchyDropPlacement } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import type {
  ArtifactListRowPlacementPort,
  ArtifactRowDropSource,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { QueryClient, QueryClientContext } from "@tanstack/react-query";
import { useCallback, useContext, useMemo } from "react";

const NEST_ONLY_POSITION = ProjectArtifactPlacementPosition.Inside;

type UseArtifactRowPlacementInput = {
  mixedSelection: MixedRowDropSelection;
  onNested?: (targetArtifactId: string) => void;
  sortActive: boolean;
  projectIdOf: (artifactId: string) => string | null | undefined;
  projectIds: readonly string[];
  viewerCanPlaceOf?: (artifactId: string) => boolean | undefined;
};

export function useArtifactRowPlacement({
  mixedSelection,
  onNested,
  projectIdOf,
  projectIds,
  sortActive,
  viewerCanPlaceOf,
}: UseArtifactRowPlacementInput): ArtifactListRowPlacementPort {
  const apiClient = useApiClientOptional();
  const readState = useMemo<PlacementStateReader | null>(
    () =>
      apiClient
        ? (path) => apiClient.get<ProjectArtifactPlacementStateResponse>(path)
        : null,
    [apiClient]
  );
  const readTree = useMemo<ProjectTreeReader | null>(
    () => (apiClient ? (path) => apiClient.get<unknown>(path) : null),
    [apiClient]
  );
  const ambientQueryClient = useContext(QueryClientContext);
  const fallbackQueryClient = useMemo(() => new QueryClient(), []);
  const queryClient = ambientQueryClient ?? fallbackQueryClient;
  const viewerMayPlace = useArtifactPlacementPermission(
    projectIds,
    readState,
    queryClient
  );
  const placement = useArtifactPlacement("");
  const nestAt = useCallback(
    (projectId: string, sourceIds: readonly string[], targetId: string) =>
      nestDestination(queryClient, sortActive, projectId, sourceIds, targetId),
    [queryClient, sortActive]
  );

  const { mutateAsync } = placement;

  return useMemo(
    () => ({
      offered: true,
      enabled: true,
      canPlaceRow: (artifact: GenericArtifact) =>
        Boolean(projectIdOf(artifact.id)) &&
        (viewerCanPlaceOf?.(artifact.id) ?? viewerMayPlace),
      onRowPointerDown: (artifactId: string) => {
        const projectId = projectIdOf(artifactId);
        if (projectId && readState) {
          readArtifactPlacementCapability(queryClient, readState, projectId);
          if (readTree) {
            startProjectTreeNestRead(queryClient, readTree, projectId);
          }
        }
      },
      prepareDrop: async (artifactId: string) => {
        const projectId = projectIdOf(artifactId);
        if (!(projectId && readState)) {
          return;
        }
        await Promise.all([
          settleArtifactPlacementState(queryClient, readState, projectId),
          readTree
            ? settleProjectTreeNestRead(queryClient, readTree, projectId)
            : undefined,
        ]);
      },
      canDrop: (
        artifact: GenericArtifact,
        target: GenericArtifact,
        position: ArtifactHierarchyDropPlacement
      ) => {
        if (position !== NEST_ONLY_POSITION) {
          return false;
        }
        const sourceIds = [artifact.id];
        const projectId = sharedProjectId(projectIdOf, sourceIds, target.id);
        return (
          projectId !== null &&
          readState !== null &&
          readArtifactPlacementCapability(queryClient, readState, projectId) &&
          nestAllowedByCachedTree(
            queryClient,
            projectId,
            sourceIds,
            target.id
          ) &&
          nestAt(projectId, sourceIds, target.id) !== null
        );
      },
      onDrop: (
        artifact: GenericArtifact,
        target: GenericArtifact,
        position: ArtifactHierarchyDropPlacement,
        selectedIds: ReadonlySet<string>,
        source: ArtifactRowDropSource = ProjectArtifactPlacementSource.Pointer
      ) => {
        const sourceIds = sourceIdsOf(artifact.id, selectedIds);
        const projectId = projectIdOf(target.id);
        if (!(projectId && position === NEST_ONLY_POSITION)) {
          return;
        }
        const place = (placedIds: readonly string[]) => {
          const projectVersion = cachedArtifactPlacementVersion(
            queryClient,
            projectId
          );
          const destination = nestAt(projectId, placedIds, target.id);
          if (
            !(
              projectVersion &&
              destination &&
              nestAllowedByCachedTree(
                queryClient,
                projectId,
                placedIds,
                target.id
              )
            )
          ) {
            return;
          }
          mutateAsync({
            expectedProjectVersions: { [projectId]: projectVersion },
            sourceArtifactIds: [...placedIds],
            destinationProjectId: projectId,
            position: destination.position,
            targetArtifactId: destination.targetArtifactId,
            source,
          }).then(
            () => onNested?.(target.id),
            () => undefined
          );
        };
        const eligible = sourceIds.filter(
          (id) =>
            sharedProjectId(projectIdOf, [id], target.id) === projectId &&
            nestAllowedByCachedTree(queryClient, projectId, [id], target.id)
        );
        if (eligible.length === sourceIds.length) {
          place(sourceIds);
          return;
        }
        if (eligible.includes(artifact.id)) {
          confirmMixedRowDrop({
            actionLabel: BULK_NEST_ACTION_LABEL,
            eligible,
            move: place,
            selection: mixedSelection,
            sourceIds,
          });
        }
      },
    }),
    [
      mixedSelection,
      mutateAsync,
      nestAt,
      onNested,
      projectIdOf,
      queryClient,
      readState,
      readTree,
      viewerCanPlaceOf,
      viewerMayPlace,
    ]
  );
}

type PlacementDocument = {
  id: string;
  projectId?: string | null;
  viewerCanPlace?: boolean;
};

export function useDocumentRowPlacement(
  documents: readonly PlacementDocument[],
  sortActive: boolean,
  mixedSelection: MixedRowDropSelection,
  onNested?: (targetArtifactId: string) => void
): ArtifactListRowPlacementPort {
  const documentById = useMemo(
    () => new Map(documents.map((document) => [document.id, document])),
    [documents]
  );
  const projectIdOf = useCallback(
    (artifactId: string) => documentById.get(artifactId)?.projectId,
    [documentById]
  );
  const viewerCanPlaceOf = useCallback(
    (artifactId: string) => documentById.get(artifactId)?.viewerCanPlace,
    [documentById]
  );
  const projectIds = useMemo(
    () => [
      ...new Set(
        documents.flatMap((document) =>
          document.projectId && document.viewerCanPlace === undefined
            ? [document.projectId]
            : []
        )
      ),
    ],
    [documents]
  );
  return useArtifactRowPlacement({
    mixedSelection,
    onNested,
    projectIdOf,
    projectIds,
    sortActive,
    viewerCanPlaceOf,
  });
}

function sourceIdsOf(
  artifactId: string,
  selectedIds: ReadonlySet<string>
): string[] {
  return selectedIds.has(artifactId) ? [...selectedIds] : [artifactId];
}

function sharedProjectId(
  projectIdOf: UseArtifactRowPlacementInput["projectIdOf"],
  sourceIds: readonly string[],
  targetId: string
): string | null {
  const projectId = projectIdOf(targetId);
  if (!projectId || sourceIds.includes(targetId)) {
    return null;
  }
  return sourceIds.every((id) => projectIdOf(id) === projectId)
    ? projectId
    : null;
}

function nestAllowedByCachedTree(
  queryClient: QueryClient,
  projectId: string,
  sourceIds: readonly string[],
  targetId: string
): boolean {
  const tree = cachedProjectTreeForNest(queryClient, projectId);
  return !tree || canNestInProjectTree(tree, sourceIds, targetId);
}

function nestDestination(
  queryClient: QueryClient,
  sortActive: boolean,
  projectId: string,
  sourceIds: readonly string[],
  targetId: string
): {
  position: ArtifactHierarchyDropPlacement;
  targetArtifactId: string;
} | null {
  if (!sortActive) {
    return { position: NEST_ONLY_POSITION, targetArtifactId: targetId };
  }
  const tree = cachedProjectTreeForNest(queryClient, projectId);
  return tree ? nestLastPlacementInTree(tree, sourceIds, targetId) : null;
}
