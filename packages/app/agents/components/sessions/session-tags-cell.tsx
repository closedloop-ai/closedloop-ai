"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ArtifactTagAvailability,
  TagEntityType,
} from "@repo/api/src/types/tag";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { EntityTagsCell } from "../../../tags/components/entity-tags-cell";

export function SessionTagsCell({
  row,
  showUnavailable = true,
}: Readonly<{ row: SessionTableRow; showUnavailable?: boolean }>) {
  if (row.tagAvailability !== ArtifactTagAvailability.Available) {
    return showUnavailable ? <GridEmptyValue /> : null;
  }

  return (
    <EntityTagsCell
      canApply={row.tagPermissions?.canApply ?? false}
      canRemove={row.tagPermissions?.canRemove ?? false}
      editLabel={`Edit tags for ${row.name}`}
      entityId={row.id}
      entityType={TagEntityType.Artifact}
      surface={ArtifactStatusEditSurface.InlineCell}
      tags={row.tags ?? []}
    />
  );
}

export function renderSessionTagsCell(row: SessionTableRow) {
  return <SessionTagsCell row={row} />;
}
