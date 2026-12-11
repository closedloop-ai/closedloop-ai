"use client";

import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { ProjectStatus } from "@repo/api/src/types/project";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import type {
  useFavoriteArtifacts,
  useToggleFavoriteArtifact,
} from "../../documents/hooks/use-artifact-favorites";
import type { ArtifactListShellController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import type { ProjectArtifactMove } from "../lib/project-artifact-list-helpers";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";
import {
  favoriteProjectSelection,
  moveProjectSelection,
} from "./project-artifact-list-actions";
import { ProjectListSelectionActions } from "./project-registered-selection-actions";

export function projectArtifactListBulkActions({
  controller,
  favorite,
  favoriteIds,
  favorites,
  manualOrderingPermitted,
  model,
  otherProjects,
  project,
  rows,
  submitMove,
  teamId,
  users,
}: {
  controller: ArtifactListShellController;
  favorite: ReturnType<typeof useToggleFavoriteArtifact>;
  favoriteIds: ReadonlySet<string>;
  favorites: ReturnType<typeof useFavoriteArtifacts>;
  manualOrderingPermitted: boolean;
  model: ProjectArtifactReadModel;
  otherProjects: readonly ProjectWithDetails[] | undefined;
  project: ProjectWithDetails;
  rows: readonly GenericArtifact[];
  submitMove: (input: ProjectArtifactMove) => Promise<unknown>;
  teamId: string;
  users: readonly User[];
}) {
  const moveSelected = async (
    targetProjectId: string,
    rowIds?: readonly string[]
  ) => {
    if (!manualOrderingPermitted) {
      return;
    }
    await moveProjectSelection(
      rows,
      new Set(rowIds ?? controller.selectedArtifactIds),
      targetProjectId,
      (artifactIds, destinationProjectId) =>
        submitMove({
          artifactIds,
          targetProjectId: destinationProjectId,
          placement: ProjectArtifactPlacementPosition.Root,
          source: ProjectArtifactPlacementSource.Api,
        }),
      () => {
        if (!rowIds) {
          controller.setSelectedArtifactIds(new Set());
        }
      }
    );
  };
  const moveProjects = (otherProjects ?? []).filter(
    (item) => item.id !== project.id && item.status !== ProjectStatus.Archived
  );
  return (
    <ProjectListSelectionActions
      artifactsById={model.artifactsById}
      favoriteIds={favoriteIds}
      favoritesLoaded={favorites.data !== undefined}
      hierarchyRows={rows}
      moveEnabled={manualOrderingPermitted}
      onClear={() => controller.setSelectedArtifactIds(new Set())}
      onFavorite={() =>
        favoriteProjectSelection(
          controller.selectedArtifactIds,
          favoriteIds,
          favorite.mutate
        )
      }
      onMove={moveSelected}
      onRetain={(ids) => controller.setSelectedArtifactIds(new Set(ids))}
      project={project}
      projects={moveProjects}
      selectedIds={controller.selectedArtifactIds}
      selectedRows={rows.filter((row) =>
        controller.selectedArtifactIds.has(row.id)
      )}
      teamId={teamId}
      users={users}
    />
  );
}
