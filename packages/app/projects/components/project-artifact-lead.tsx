import { ArtifactType } from "@repo/api/src/types/artifact";
import { ProjectArtifactPlacementSource } from "@repo/api/src/types/project-artifact-placement";
import { Button } from "@repo/design-system/components/ui/button";
import { getTableCellPrimitiveStateValue } from "@repo/design-system/components/ui/table-cell-primitives";
import { TableCellValueState } from "@repo/design-system/components/ui/table-cell-value-state";
import type { GridTableV2LeadContext } from "@repo/design-system/lib/grid-table-v2-types";
import type { ComponentProps } from "react";
import { ArtifactHierarchyControls } from "../../shared/components/generic-artifact-surface/preview/components/artifact-hierarchy-controls";
import { ArtifactHierarchyLead } from "../../shared/components/generic-artifact-surface/preview/components/artifact-hierarchy-row";
import {
  EditableArtifactLead,
  GenericArtifactLead,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-cells";
import type { ArtifactListShellController } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { hierarchyAvailabilityState } from "../../shared/lib/hierarchy-availability-state";
import { PROJECT_ARTIFACT_LIST_RETRY_LABEL } from "../lib/project-artifact-list-copy";
import { groupHasParentRow } from "../lib/project-artifact-list-helpers";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";
import { adjacentArtifactGroup } from "./project-artifact-list-actions";
import { ProjectArtifactNarrowLead } from "./project-artifact-narrow-lead";
import { ProjectArtifactTitle } from "./project-artifact-title";
import {
  type ProjectTreeChildLoad,
  ProjectTreeChildLoadState,
} from "./project-tree-expansion-pages";

export type ProjectArtifactTreeReadState = {
  childLoadByParentId: ReadonlyMap<string, ProjectTreeChildLoad>;
  hierarchyByArtifactId: ProjectArtifactReadModel["hierarchyByArtifactId"];
};

type ProjectArtifactLeadProps = {
  context: GridTableV2LeadContext;
  row: GenericArtifact;
  controller: ArtifactListShellController;
  editHandlers: ComponentProps<
    typeof ProjectArtifactNarrowLead
  >["editHandlers"];
  href: string | undefined;
  model: ProjectArtifactReadModel;
  performGroupDrop: (
    id: string,
    field: string,
    value: string,
    secondaryField?: string,
    secondaryValue?: string,
    placementPosition?: "start" | "end",
    surface?: undefined,
    source?: typeof ProjectArtifactPlacementSource.Keyboard
  ) => void;
  rename: (
    id: string,
    title: string,
    options?: { advanceToNewRow?: boolean }
  ) => void;
  treeGrid?: boolean;
  treeReadState?: ProjectArtifactTreeReadState;
  viewController: ArtifactListShellController;
};

export function ProjectArtifactLead(props: ProjectArtifactLeadProps) {
  const { context, controller, model, row, viewController } = props;
  const source = model.artifactsById.get(row.id);
  const hierarchy = controller.hierarchyRowForArtifact(row);
  const lead =
    source?.type === ArtifactType.Document ? (
      <EditableArtifactLead
        artifact={row}
        narrow={context.isNarrowList}
        onCommit={props.rename}
        onOpenArtifact={controller.onOpenArtifact}
        openHref={props.href}
        preferTitleSpace
      />
    ) : (
      <ProjectArtifactTitle
        external={source?.type === ArtifactType.Deployment}
        href={props.href}
        lead={<GenericArtifactLead artifact={row} />}
        title={row.title}
      />
    );
  const responsiveLead =
    context.isNarrowList && source ? (
      <ProjectArtifactNarrowLead
        artifact={source}
        editHandlers={props.editHandlers}
      >
        {lead}
      </ProjectArtifactNarrowLead>
    ) : (
      lead
    );
  if (props.treeGrid) {
    const childLoad = props.treeReadState?.childLoadByParentId.get(row.id);
    return (
      <div className="flex min-w-0 items-center gap-1">
        {responsiveLead}
        {getTableCellPrimitiveStateValue({
          state:
            projectHierarchyParentReadState(row.id, props.treeReadState) ??
            undefined,
        })}
        {childLoad?.state === ProjectTreeChildLoadState.Error ? (
          <Button
            onClick={(event) => {
              event.stopPropagation();
              childLoad.retry();
            }}
            size="sm"
            variant="outline"
          >
            {PROJECT_ARTIFACT_LIST_RETRY_LABEL}
          </Button>
        ) : null}
      </div>
    );
  }
  if (!hierarchy) {
    return responsiveLead;
  }
  const groupedLead = controller.groupBy !== "none";
  return (
    <ArtifactHierarchyLead
      artifact={row}
      depth={hierarchy.depth}
      expanded={controller.hierarchyView.isExpanded(row.id)}
      hasChildren={hierarchy.hasChildren}
      onToggleExpanded={controller.hierarchyView.toggleExpanded}
      reserveExpanderSpace={
        !context.isNarrowList &&
        (!groupedLead ||
          groupHasParentRow(
            controller.groupedArtifacts,
            row.id,
            (item) =>
              controller.hierarchyRowForArtifact(item)?.hasChildren === true
          ))
      }
    >
      {viewController.manualOrderingActive &&
      !context.isNarrowList &&
      !groupedLead ? (
        <div className="[&_span.flex>span:first-of-type]:w-20">{lead}</div>
      ) : (
        responsiveLead
      )}
    </ArtifactHierarchyLead>
  );
}

export function ProjectArtifactReorderControl({
  controller,
  performGroupDrop,
  row,
  viewController,
}: Pick<
  ProjectArtifactLeadProps,
  "controller" | "performGroupDrop" | "row" | "viewController"
>) {
  return (
    <ArtifactHierarchyControls
      artifact={row}
      onMoveDown={() => viewController.moveArtifactManually(row.id, "down")}
      onMoveGroupByOffset={
        controller.groupedArtifacts
          ? (offset) => {
              const adjacent = adjacentArtifactGroup(
                controller.groupedArtifacts ?? [],
                row.id,
                offset
              );
              if (!adjacent) {
                return;
              }
              performGroupDrop(
                row.id,
                controller.groupBy,
                adjacent.destinationKey,
                controller.secondaryGroupBy,
                adjacent.subgroupKey,
                "end",
                undefined,
                ProjectArtifactPlacementSource.Keyboard
              );
            }
          : undefined
      }
      onMoveIn={() => viewController.moveArtifactManually(row.id, "in")}
      onMoveOut={() => viewController.moveArtifactManually(row.id, "out")}
      onMoveUp={() => viewController.moveArtifactManually(row.id, "up")}
    />
  );
}

export function projectHierarchyParentReadState(
  parentId: string,
  readState: ProjectArtifactTreeReadState | undefined
): TableCellValueState | null {
  const childLoad = readState?.childLoadByParentId.get(parentId);
  if (childLoad?.state === ProjectTreeChildLoadState.Error) {
    return TableCellValueState.Error;
  }
  if (childLoad?.state === ProjectTreeChildLoadState.Loading) {
    return TableCellValueState.Loading;
  }
  return (
    hierarchyAvailabilityState(
      readState?.hierarchyByArtifactId.get(parentId)?.availability
    ) ?? null
  );
}
