import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { treeHasRenderableArtifacts } from "@repo/app/documents/lib/table-view-pipeline";

export type MyTasksListStateInput = {
  rawArtifactCount: number;
  mergedTreeData: ProjectTreeResponse | null | undefined;
  isUserLoading: boolean;
  isUserError: boolean;
  isArtifactsLoading: boolean;
  isArtifactsFetching: boolean;
  isArtifactsError: boolean;
  isProjectsLoading: boolean;
  isRowSourceLoading: boolean;
  isRowSourceError: boolean;
  isServerPagedList: boolean;
  renderableRowCount: number;
};

export type MyTasksListState = {
  hasAnyTasks: boolean;
  isTasksError: boolean;
  isTasksLoading: boolean;
  isTotalSettled: boolean;
};

export function resolveMyTasksListState({
  rawArtifactCount,
  mergedTreeData,
  isUserLoading,
  isUserError,
  isArtifactsLoading,
  isArtifactsFetching,
  isArtifactsError,
  isProjectsLoading,
  isRowSourceLoading,
  isRowSourceError,
  isServerPagedList,
  renderableRowCount,
}: MyTasksListStateInput): MyTasksListState {
  const hasAnyTasks =
    rawArtifactCount > 0 || treeHasRenderableArtifacts(mergedTreeData);
  const hasRenderableRows = isServerPagedList
    ? renderableRowCount > 0
    : hasAnyTasks;
  const isTasksError = isUserError || isArtifactsError || isRowSourceError;
  const isSettling =
    isUserLoading ||
    isArtifactsLoading ||
    isProjectsLoading ||
    (!hasRenderableRows && (isArtifactsFetching || isRowSourceLoading));
  const isDocumentsStreamCounted = !isServerPagedList;
  const isTotalSettled = !(
    isUserLoading ||
    (isDocumentsStreamCounted && (isArtifactsLoading || isArtifactsFetching)) ||
    isRowSourceLoading
  );
  return {
    hasAnyTasks,
    isTasksError,
    isTasksLoading: !isTasksError && isSettling,
    isTotalSettled,
  };
}
