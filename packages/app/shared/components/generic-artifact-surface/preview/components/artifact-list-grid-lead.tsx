"use client";

import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import type { GridTableV2LeadContext } from "@repo/design-system/lib/grid-table-v2-types";
import type { ReactNode } from "react";
import type { GenericArtifact } from "../fixtures";
import { ArtifactHierarchyControls } from "./artifact-hierarchy-controls";
import { ArtifactHierarchyLead } from "./artifact-hierarchy-row";
import {
  EditableArtifactLead,
  renderGenericArtifactCell,
} from "./artifact-list-cells";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "./artifact-list-shell-content";

export function renderArtifactListGridLead(
  controller: ArtifactListShellController & {
    host?: ArtifactListHostRendering;
  },
  artifact: GenericArtifact,
  context: GridTableV2LeadContext,
  hierarchyGrid: boolean
): ReactNode {
  if (controller.host?.renderLead) {
    return controller.host.renderLead(artifact, context);
  }
  const lead = (
    <EditableArtifactLead
      artifact={artifact}
      collapseOnScroll={context.collapseOnScroll}
      narrow={context.isNarrowList}
      onCommit={controller.updateArtifactTitle}
      onOpenArtifact={controller.onOpenArtifact}
      openHref={controller.onOpenArtifactHref?.(artifact)}
    />
  );
  const responsiveLead = context.isNarrowList ? (
    <div className="flex min-w-0 items-center gap-2">
      {renderGenericArtifactCell(
        "status",
        artifact,
        controller.customFields,
        controller.artifacts,
        controller.updateArtifact,
        ArtifactStatusVariant.Icon
      )}
      <div className="min-w-0 flex-1">{lead}</div>
    </div>
  ) : (
    lead
  );
  const row = controller.hierarchyRowForArtifact(artifact);
  if (hierarchyGrid || !row) {
    return responsiveLead;
  }
  return (
    <ArtifactHierarchyLead
      artifact={artifact}
      depth={row.depth}
      expanded={controller.hierarchyView.isExpanded(artifact.id)}
      hasChildren={row.hasChildren}
      onToggleExpanded={controller.hierarchyView.toggleExpanded}
      reorderControl={
        controller.host?.rowPlacement?.offered
          ? null
          : renderArtifactReorderControl(controller, artifact)
      }
    >
      {responsiveLead}
    </ArtifactHierarchyLead>
  );
}

export function renderArtifactReorderControl(
  controller: ArtifactListShellController,
  artifact: GenericArtifact
): ReactNode {
  if (!controller.manualOrderingActive) {
    return null;
  }
  return (
    <ArtifactHierarchyControls
      artifact={artifact}
      onMoveDown={() => controller.moveArtifactManually(artifact.id, "down")}
      onMoveIn={() => controller.moveArtifactManually(artifact.id, "in")}
      onMoveOut={() => controller.moveArtifactManually(artifact.id, "out")}
      onMoveUp={() => controller.moveArtifactManually(artifact.id, "up")}
    />
  );
}
