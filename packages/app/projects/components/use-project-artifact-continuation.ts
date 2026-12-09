"use client";

import {
  type ProjectTreeRootOrder,
  ProjectTreeRootSort,
  projectTreeRootOrderSchema,
} from "@repo/api/src/types/project-tree-root-order";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { useEffect } from "react";
import {
  documentCustomFieldColumnId,
  documentCustomFieldIdFromColumnId,
} from "../../documents/components/documents-prototype-custom-fields";
import { artifactFilterKey } from "../../shared/components/generic-artifact-surface/preview/components/artifact-filter-key";
import type { ArtifactListShellController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { PROJECT_LOADING_LABEL } from "../lib/project-artifact-list-copy";
import type { ProjectArtifactListProps } from "./project-artifact-list-props";

/** Attach bounded Project tree pages to the shared scroll and load-more behavior. */
export function useProjectArtifactContinuation({
  controller,
  rootContinuation,
  rows,
  identity,
  tab,
  persistenceKey,
}: {
  controller: ArtifactListShellController;
  rootContinuation: ProjectArtifactListProps["rootContinuation"];
  rows: GenericArtifact[];
  identity: readonly string[];
  tab: NonNullable<ProjectArtifactListProps["category"]>;
  persistenceKey: string | null;
}): PagedListSource<GenericArtifact> | undefined {
  const { sortDir } = controller;
  const sortColumn = controller.sortActive ? controller.sortBy : null;
  const scrollIdentity = JSON.stringify([
    artifactFilterKey(
      controller.filters,
      controller.customFieldFilters,
      controller.extensionFilters
    ),
    sortColumn,
    sortDir,
    controller.groupBy,
    controller.secondaryGroupBy,
  ]);
  const onScrollScopeChange = rootContinuation?.onScopeChange;
  useEffect(() => {
    if (controller.routeRestored && onScrollScopeChange) {
      const sort = sortColumn
        ? projectTreeRootOrderSchema.safeParse({
            by:
              sortColumn === ARTIFACT_NAME_COLUMN
                ? ProjectTreeRootSort.Title
                : (documentCustomFieldIdFromColumnId(sortColumn) ?? sortColumn),
            direction: sortDir,
          })
        : undefined;
      onScrollScopeChange({
        key: scrollIdentity,
        layout: controller.layout,
        tab,
        ...(sort?.success && { rootOrder: sort.data }),
      });
    }
  }, [
    controller.layout,
    controller.routeRestored,
    onScrollScopeChange,
    scrollIdentity,
    sortColumn,
    sortDir,
    tab,
  ]);
  if (!rootContinuation || controller.layout !== "list") {
    return undefined;
  }
  const { onScopeChange: _onScopeChange, scope, ...walk } = rootContinuation;
  return {
    ...walk,
    rows,
    total: null,
    hasMore: walk.hasMore && !walk.isError,
    queryIdentity: [...identity, scope],
    restoreKey: persistenceKey ? `${persistenceKey}:scroll` : null,
    loadingLabel: PROJECT_LOADING_LABEL,
    batchColumns: [],
  };
}

/** Map the returned order to the list's column IDs, including custom fields. */
export function projectListSourceSort(
  rootOrder: ProjectTreeRootOrder | undefined
) {
  if (!rootOrder) {
    return undefined;
  }
  return {
    by: projectListColumnForRootOrder(rootOrder.by),
    direction: rootOrder.direction,
  };
}

const ARTIFACT_NAME_COLUMN = "name";

function projectListColumnForRootOrder(by: ProjectTreeRootOrder["by"]) {
  if (by === ProjectTreeRootSort.Title) {
    return ARTIFACT_NAME_COLUMN;
  }
  return Object.values<string>(ProjectTreeRootSort).includes(by)
    ? by
    : documentCustomFieldColumnId(by);
}
