"use client";

import { ArtifactBoard } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board";
import {
  type ArtifactBoardFieldDefinition,
  ArtifactBoardFieldSlot,
  type ArtifactBoardItem,
  type ArtifactBoardLane,
  type ArtifactBoardMove,
  ArtifactBoardMutationState,
  ArtifactBoardSelectionIntent,
  type ArtifactBoardSelectionIntent as ArtifactBoardSelectionIntentValue,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import { useState } from "react";
import type { SessionRow } from "./fixtures";

const BOARD_FIELDS: readonly ArtifactBoardFieldDefinition[] = [
  { id: "owner", label: "Owner", slot: ArtifactBoardFieldSlot.Start },
  { id: "duration", label: "Duration", slot: ArtifactBoardFieldSlot.Start },
];
const BOARD_VISIBLE_FIELD_IDS = BOARD_FIELDS.map((field) => field.id);
const SESSION_TYPE_LABEL = "Session";

export function SessionsBoard({
  groupFieldId,
  groups,
}: {
  groupFieldId: string;
  groups: readonly GridTableV2Group<SessionRow>[];
}) {
  const [movedLane, setMovedLane] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const laneOf = (row: SessionRow, groupKey: string) =>
    movedLane[`${groupFieldId}:${row.id}`] ?? groupKey;
  const items = groups.flatMap((group) =>
    group.items.map(
      (row): ArtifactBoardItem => ({
        fieldValues: { duration: row.duration, owner: row.owner },
        id: row.id,
        laneId: laneOf(row, group.key),
        parentId: null,
        rootId: row.id,
        slug: row.slug,
        title: row.name,
        typeLabel: SESSION_TYPE_LABEL,
      })
    )
  );
  const lanes = groups.map(
    (group): ArtifactBoardLane => ({
      id: group.key,
      label: group.label,
      rootIds: items
        .filter((item) => item.laneId === group.key)
        .map((item) => item.id),
    })
  );

  const move = ({ rootIds, target }: ArtifactBoardMove) =>
    setMovedLane((current) => {
      const next = { ...current };
      for (const rootId of rootIds) {
        next[`${groupFieldId}:${rootId}`] = target.laneId;
      }
      return next;
    });
  const select = (itemId: string, intent: ArtifactBoardSelectionIntentValue) =>
    setSelectedIds((current) =>
      intent === ArtifactBoardSelectionIntent.Toggle
        ? toggleId(current, itemId)
        : [itemId]
    );

  return (
    <div className="flex min-h-96 bg-background py-4">
      <ArtifactBoard
        feedback={{ state: ArtifactBoardMutationState.Idle }}
        fields={BOARD_FIELDS}
        getDropTargetLabel={(target) =>
          lanes.find((lane) => lane.id === target.laneId)?.label ??
          target.laneId
        }
        items={items}
        lanes={lanes}
        onMove={move}
        onOpen={(item) => setSelectedIds([item.id])}
        onSelectionChange={select}
        primaryGroupFieldId={groupFieldId}
        secondaryGroupFieldId={null}
        selectedIds={selectedIds}
        visibleFieldIds={BOARD_VISIBLE_FIELD_IDS}
      />
    </div>
  );
}

function toggleId(current: readonly string[], id: string): string[] {
  return current.includes(id)
    ? current.filter((candidate) => candidate !== id)
    : [...current, id];
}
