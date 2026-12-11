"use client";

import type { ProductGridTableV2Props } from "@repo/app/shared/components/product-grid-table-v2";
import type { GRID_TABLE_V2_CAPABILITY_KINDS } from "../../../../lib/grid-table-v2-capability-kinds";
import { AddFieldHeaderButton } from "../../../add-field-header-button";
import type { GenericArtifact } from "../fixtures";
import { artifactListColumnProps } from "./artifact-list-column-props";
import { artifactListFavorite } from "./artifact-list-favorite";
import { artifactListGridInlineCreate } from "./artifact-list-grid-inline-create";
import { renderArtifactListGridLead } from "./artifact-list-grid-lead";
import type { ArtifactListShellController } from "./artifact-list-shell-content";

export const ARTIFACT_LIST_GRID_CAPABILITIES = {
  columns: artifactListColumnProps,
  favorite: artifactListFavorite,
  inlineCreate: artifactListGridInlineCreate,
  lead: renderArtifactListGridLead,
  trailingHeader: artifactListTrailingHeader,
} as const;

export const ARTIFACT_LIST_HIERARCHY_SOURCE = {
  document: "PRD-726",
  versionId: "01a164ed-0461-74fd-8164-7cc826f54e9c",
  quote:
    "compact indentation, disclosure controls, connector treatment, parent-child row order, preserved expansion, and accessible tree-grid semantics",
} as const;

export const ARTIFACT_LIST_DRAG_SOURCE = {
  document: "ISS-13431",
  versionId: "01a18eba-e07a-729a-a088-690192818418",
  quote:
    "below 768px, All Artifacts hides the drag handle and collapses the empty expand slot; only rows with children keep the expand control. Drag reordering remains available at 768px and wider.",
} as const;

export const ARTIFACT_LIST_HIERARCHY_ONLY_CAPABILITIES = {
  canDropOnRow: ARTIFACT_LIST_DRAG_SOURCE,
  compactTreeLead: ARTIFACT_LIST_HIERARCHY_SOURCE,
  getChildren: ARTIFACT_LIST_HIERARCHY_SOURCE,
  onRowDrop: ARTIFACT_LIST_DRAG_SOURCE,
  rowDragPreviewLabel: ARTIFACT_LIST_DRAG_SOURCE,
  rowExpansion: ARTIFACT_LIST_HIERARCHY_SOURCE,
} as const satisfies Partial<
  Record<
    keyof typeof GRID_TABLE_V2_CAPABILITY_KINDS,
    typeof ARTIFACT_LIST_HIERARCHY_SOURCE | typeof ARTIFACT_LIST_DRAG_SOURCE
  >
>;

export const ARTIFACT_LIST_HIERARCHY_ONLY_NESTED_CAPABILITIES = {
  "renderAfterRows.props.gridTemplateColumns": ARTIFACT_LIST_HIERARCHY_SOURCE,
} as const satisfies Partial<
  Record<
    `${keyof typeof GRID_TABLE_V2_CAPABILITY_KINDS}.props.gridTemplateColumns`,
    typeof ARTIFACT_LIST_HIERARCHY_SOURCE
  >
>;

function artifactListTrailingHeader(
  controller: Pick<
    ArtifactListShellController,
    "setAddFieldOpen" | "showAddFieldButton"
  >
): ProductGridTableV2Props<GenericArtifact>["trailingHeader"] {
  if (!controller.showAddFieldButton) {
    return undefined;
  }
  return (navigationProps, columnIndex) => (
    <AddFieldHeaderButton
      columnIndex={columnIndex}
      navigationProps={navigationProps}
      onClick={() => controller.setAddFieldOpen(true)}
    />
  );
}
