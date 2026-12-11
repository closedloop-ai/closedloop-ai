"use client";

import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { parseProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { Button } from "@repo/design-system/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { cloneElement, isValidElement, type ReactNode } from "react";
import type { RowEditHandlers } from "../../documents/components/table/row-edit-context";
import { useApiClientOptional } from "../../shared/api/use-api-client-optional";
import type { ArtifactListColumnExtension } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactListToolbar } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar";
import { GenericArtifactListView } from "../../shared/components/generic-artifact-surface/preview/components/artifact-shells";
import { projectTreeKeys } from "../hooks/project-tree-keys";
import { projectBoardListToolbar } from "../lib/project-artifact-board-list-filters";
import {
  PROJECT_ARTIFACT_LIST_RETRY_LABEL,
  PROJECT_LOADING_LABEL,
} from "../lib/project-artifact-list-copy";
import { ProjectArtifactListBoard } from "./project-artifact-list-board";
import { ProjectListLayout } from "./project-artifact-list-layout";
import { ProjectSelectionActions } from "./project-artifact-selection-actions";
import { ProjectArtifactsLoading } from "./project-artifacts-loading";
import { useAnnounceProjectLoading } from "./project-loading-announcement";
import { ProjectListSelectionActions } from "./project-registered-selection-actions";

export type ProjectArtifactListHost = ArtifactListHostRendering & {
  renderTreeLead: NonNullable<ArtifactListHostRendering["renderLead"]>;
};

export function ProjectArtifactListResult({
  board,
  controller,
  expansionLoader,
  hasMoreRootPages,
  hierarchyIncomplete = false,
  host,
  isLoadingMoreRootPages,
  loadMoreRootPages,
  loadMoreRootPagesFailed,
  loading,
}: {
  board: Readonly<{
    customFieldColumns: readonly ArtifactListColumnExtension[];
    customFields?: readonly CustomFieldWithOptions[];
    editHandlers: RowEditHandlers;
    project: ProjectWithDetails;
    teamId: string;
  }>;
  controller: ArtifactListShellController;
  expansionLoader: ReactNode;
  hasMoreRootPages?: boolean;
  hierarchyIncomplete?: boolean;
  host: ProjectArtifactListHost;
  isLoadingMoreRootPages?: boolean;
  loadMoreRootPages?: () => void;
  loadMoreRootPagesFailed?: boolean;
  loading: boolean;
}) {
  const pageAnnounces = useAnnounceProjectLoading(loading);
  const listHost: ProjectArtifactListHost = loading
    ? {
        ...host,
        loadingRowsLabel: PROJECT_LOADING_LABEL,
        loadingRowsSilent: pageAnnounces,
        pagination: null,
      }
    : host;
  if (loading && controller.layout === "board") {
    return (
      <>
        <ArtifactListToolbar controller={{ ...controller, host }} />
        <ProjectArtifactsLoading
          announce={!pageAnnounces}
          columnIds={controller.visibleColumnIds}
        />
      </>
    );
  }
  const showHierarchyTree =
    controller.hierarchyView.enabled &&
    controller.layout === "list" &&
    controller.groupBy === "none" &&
    !("resultsState" in host || host.emptyState);
  const artifactList = (
    <GenericArtifactListView
      controller={controller}
      host={
        showHierarchyTree
          ? {
              ...listHost,
              hierarchyGrid: true,
              isHierarchyTotalPartial:
                hasMoreRootPages === true || hierarchyIncomplete,
              compactTreeLead: true,
              renderLead: host.renderTreeLead,
              bulkActions: controller.manualOrderingActive ? (
                <HierarchySelectionReadiness actions={host.bulkActions} />
              ) : (
                host.bulkActions
              ),
            }
          : listHost
      }
    />
  );
  const list = (
    <>
      {expansionLoader}
      <div
        className={
          showHierarchyTree
            ? "flex min-h-0 w-full min-w-0 max-w-[100dvw] flex-1 flex-col overflow-hidden"
            : "contents"
        }
        data-testid={showHierarchyTree ? "project-hierarchy-host" : undefined}
      >
        {artifactList}
      </div>
      {hasMoreRootPages &&
        loadMoreRootPages &&
        (!host.pagedSource || loadMoreRootPagesFailed) && (
          <div className="flex justify-center px-4 pb-4">
            <Button
              disabled={isLoadingMoreRootPages}
              onClick={loadMoreRootPages}
              variant="outline"
            >
              {rootContinuationLabel(
                isLoadingMoreRootPages,
                loadMoreRootPagesFailed
              )}
            </Button>
          </div>
        )}
    </>
  );
  return (
    <ProjectListLayout
      board={
        <ProjectArtifactListBoard
          {...board}
          groupBy={controller.groupBy}
          toolbar={projectBoardListToolbar(
            controller,
            board.customFieldColumns
          )}
          visibleColumnIds={controller.visibleColumnIds}
        />
      }
      controller={controller}
      host={host}
      list={list}
    />
  );
}

function HierarchySelectionReadiness({ actions }: { actions: ReactNode }) {
  const apiClient = useApiClientOptional();
  const queryClient = useQueryClient();
  if (
    !isValidElement<{ onMove: (projectId: string) => Promise<unknown> }>(
      actions
    )
  ) {
    return actions;
  }
  if (
    actions.type !== ProjectSelectionActions &&
    actions.type !== ProjectListSelectionActions
  ) {
    return actions;
  }
  return cloneElement(actions, {
    onMove: async (destinationProjectId) => {
      if (apiClient) {
        await queryClient
          .fetchQuery({
            queryKey: projectTreeKeys.detail(destinationProjectId),
            queryFn: async () =>
              parseProjectTreeResponse(
                await apiClient.get<unknown>(
                  `/projects/${destinationProjectId}/tree`
                )
              ),
          })
          .catch(() => undefined);
      }
      return actions.props.onMove(destinationProjectId);
    },
  });
}

function rootContinuationLabel(
  loading: boolean | undefined,
  failed: boolean | undefined
): string {
  if (loading) {
    return "Loading...";
  }
  return failed ? PROJECT_ARTIFACT_LIST_RETRY_LABEL : "Load more";
}
