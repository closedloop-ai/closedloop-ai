"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { TagEntityType, TagSummary } from "@repo/api/src/types/tag";
import { TagChips } from "@repo/app/shared/components/tag-chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import type { QueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { TagPicker } from "./tag-picker";

type EntityTagsCellProps = {
  canApply: boolean;
  canRemove: boolean;
  editLabel: string;
  emptyValue?: ReactNode;
  entityId: string | null;
  entityType: TagEntityType;
  maxVisible?: number;
  onChipClick?: (tag: TagSummary) => void;
  tags: TagSummary[];
  queryClient?: QueryClient;
  surface: ArtifactStatusEditSurface;
};

const DEFAULT_MAX_VISIBLE_CHIPS = 2;

export const INLINE_CELL_TRIGGER_CLASSES =
  "flex shrink-0 items-center gap-1 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function EntityTagsCell({
  canApply,
  canRemove,
  editLabel,
  emptyValue = <GridEmptyValue />,
  entityId,
  entityType,
  maxVisible = DEFAULT_MAX_VISIBLE_CHIPS,
  onChipClick,
  tags,
  queryClient,
  surface,
}: Readonly<EntityTagsCellProps>) {
  const chipRunRef = useRef<HTMLDivElement>(null);
  const [openChipRunSize, setOpenChipRunSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [snapshotEntityId, setSnapshotEntityId] = useState(entityId);
  if (snapshotEntityId !== entityId) {
    setSnapshotEntityId(entityId);
    setOpenChipRunSize(null);
  }
  const canMutate =
    Boolean(entityId) && (canApply || (canRemove && tags.length > 0));
  if (!(canMutate && entityId)) {
    return tags.length > 0 ? (
      <TagChips maxVisible={maxVisible} tags={tags} />
    ) : (
      emptyValue
    );
  }

  const chipsRideBesideTheTrigger = Boolean(onChipClick);
  const chips = (
    <div
      className="inline-flex shrink-0"
      ref={chipRunRef}
      style={
        openChipRunSize === null
          ? undefined
          : {
              minWidth: openChipRunSize.width,
              minHeight: openChipRunSize.height,
            }
      }
    >
      <TagChips maxVisible={maxVisible} onChipClick={onChipClick} tags={tags} />
    </div>
  );

  const picker = (
    <TagPicker
      appliedTags={tags}
      canApply={canApply}
      canRemove={canRemove}
      entityId={entityId}
      entityType={entityType}
      onOpenChange={(nextOpen) => {
        const bounds = chipRunRef.current?.getBoundingClientRect();
        setOpenChipRunSize(
          nextOpen && bounds
            ? { width: bounds.width, height: bounds.height }
            : null
        );
      }}
      queryClient={queryClient}
      showAppliedChips={false}
      showCreate={canApply}
      surface={surface}
      trigger={
        <button
          aria-label={editLabel}
          className={INLINE_CELL_TRIGGER_CLASSES}
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          {chipsRideBesideTheTrigger ? null : chips}
          {canApply ? (
            <PlusIcon aria-hidden className="size-3.5 text-muted-foreground" />
          ) : null}
        </button>
      }
    />
  );

  return chipsRideBesideTheTrigger ? (
    <div className="flex min-w-0 items-center gap-1">
      {chips}
      {picker}
    </div>
  ) : (
    picker
  );
}
