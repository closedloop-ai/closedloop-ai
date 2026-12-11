"use client";

import {
  type TableBulkActionDescriptor,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import {
  ArrowRightLeftIcon,
  CheckIcon,
  StarIcon,
  UserRoundIcon,
} from "lucide-react";
import {
  BULK_OWNER_ACTION_LABEL,
  BULK_STATUS_ACTION_LABEL,
} from "../../../shared/bulk-actions/bulk-selection-copy";
import {
  MOVE_TO_PROJECT_BULK_ACTION_LABEL,
  MoveToProjectBulkActionIcon,
} from "../../../shared/bulk-actions/move-to-project-presentation";
import { genericArtifactStatusKeyLabel } from "../../../shared/components/generic-artifact-surface/generic-artifact-status";
import { EDITABLE_OWNERS } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-owners";
import type { ArtifactListShellController } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import { TagPlusIcon } from "../../../tags/components/tag-action-icons";
import {
  BULK_TAG_ACTION_LABEL,
  BULK_TAG_EMPTY_LABEL,
} from "../../../tags/lib/bulk-tag-labels";
import type { ArtifactAssignment } from "./my-artifacts-design-fixtures";
import { myArtifactsLabels } from "./my-artifacts-design-labels";
import { isNewAssignment } from "./my-artifacts-design-model";

const NO_MATCHES = "No matches";
const NO_STATUSES = "No statuses available";

export function myArtifactsBulkActions({
  artifacts,
  assignments,
  controller,
  markSeen,
  selectedIds,
}: {
  artifacts: readonly GenericArtifact[];
  assignments: Readonly<Record<string, ArtifactAssignment>>;
  controller: ArtifactListShellController;
  markSeen: (id: string) => void;
  selectedIds: readonly string[];
}): TableBulkActionDescriptor[] {
  const actions: TableBulkActionDescriptor[] = [
    {
      icon: <StarIcon />,
      id: "favorite",
      kind: "command",
      label: "Favorite",
      onSelect: () => controller.applyBulkAction("favorite"),
      undo: TableBulkActionUndo.Supported,
    },
    {
      emptyLabel: NO_MATCHES,
      icon: <UserRoundIcon />,
      id: "assign-owner",
      kind: "picker",
      label: BULK_OWNER_ACTION_LABEL,
      onSelect: (_rowIds, option) => {
        controller.applyBulkAction("assign-owner", option.label);
        return true;
      },
      options: EDITABLE_OWNERS.map(({ name }) => ({ id: name, label: name })),
      undo: TableBulkActionUndo.Supported,
    },
    {
      emptyLabel: NO_STATUSES,
      icon: <ArrowRightLeftIcon />,
      id: "status",
      kind: "picker",
      label: BULK_STATUS_ACTION_LABEL,
      onSelect: (_rowIds, option) => {
        controller.applyBulkStatus(option.id);
        return true;
      },
      options: controller.bulkStatusOptions.map(({ key }) => ({
        id: key,
        label: genericArtifactStatusKeyLabel(key),
      })),
      undo: TableBulkActionUndo.Supported,
    },
    {
      emptyLabel: BULK_TAG_EMPTY_LABEL,
      icon: <TagPlusIcon />,
      id: "add-tag",
      kind: "picker",
      label: BULK_TAG_ACTION_LABEL,
      onSelect: (_rowIds, option) => {
        controller.applyBulkAction("add-tag", option.label);
        return true;
      },
      options: controller.tagDefinitions.map(({ label }) => ({
        id: label,
        label,
      })),
      undo: TableBulkActionUndo.Supported,
    },
    {
      emptyLabel: NO_MATCHES,
      icon: <MoveToProjectBulkActionIcon />,
      id: "move-to-project",
      kind: "picker",
      label: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
      onSelect: (_rowIds, option) => {
        controller.applyBulkAction("add-to-project", option.label);
        return true;
      },
      options: projectOptions(artifacts),
      undo: TableBulkActionUndo.Supported,
    },
  ];
  if (selectedIds.some((id) => isNewAssignment(assignments[id]))) {
    actions.push({
      icon: <CheckIcon />,
      id: "mark-seen",
      kind: "command",
      label: myArtifactsLabels.markSeen,
      onSelect: (rowIds, selection) => {
        for (const id of rowIds) {
          markSeen(id);
        }
        selection.clear();
      },
      undo: TableBulkActionUndo.NotImplemented,
    });
  }
  return actions;
}

function projectOptions(artifacts: readonly GenericArtifact[]) {
  const names = [
    ...new Set(
      artifacts.flatMap(({ project }) => (project === null ? [] : [project]))
    ),
  ].sort((left, right) => left.localeCompare(right));
  return names.map((name) => ({ id: name, label: name }));
}
