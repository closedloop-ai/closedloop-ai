import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { ProjectArtifactPlacementRootUpdates } from "@repo/api/src/types/project-artifact-placement";
import { reportFirstFailure } from "@repo/app/shared/lib/report-first-failure";

type ProjectGroupFieldWriters = {
  onUpdateAssignee: (id: string, assigneeId: string | null) => WriteResult;
  onUpdatePriority: (
    id: string,
    priority: NonNullable<
      ProjectArtifactPlacementRootUpdates["priority"]
    > | null
  ) => WriteResult;
  onUpdateStatus: (
    id: string,
    status: NonNullable<ProjectArtifactPlacementRootUpdates["status"]>,
    surface: ArtifactStatusEditSurface
  ) => WriteResult;
  onSetTags: (id: string, tagIds: readonly string[]) => WriteResult;
};

type WriteResult = Promise<unknown> | undefined;

export function writeProjectGroupFields(
  writers: ProjectGroupFieldWriters,
  artifactIds: readonly string[],
  updates: ProjectArtifactPlacementRootUpdates,
  onFailure?: (error: unknown) => void
): void {
  const settling: Promise<unknown>[] = [];
  const track = (result: WriteResult) => {
    if (result) {
      settling.push(result);
    }
  };
  for (const id of artifactIds) {
    if (updates.status !== undefined) {
      track(
        writers.onUpdateStatus(
          id,
          updates.status,
          ArtifactStatusEditSurface.InlineCell
        )
      );
    }
    if (updates.priority !== undefined) {
      track(writers.onUpdatePriority(id, updates.priority));
    }
    if (updates.assigneeId !== undefined) {
      track(writers.onUpdateAssignee(id, updates.assigneeId));
    }
    if (updates.tagIds !== undefined) {
      track(writers.onSetTags(id, updates.tagIds));
    }
  }
  if (settling.length > 0) {
    reportFirstFailure(settling, (error) => onFailure?.(error));
  }
}
