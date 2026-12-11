"use client";

import { ListRowDragHandle } from "@repo/app/shared/components/list-row-drag-handle";
import type { KeyboardEvent } from "react";
import type { GenericArtifact } from "../fixtures";

export function ArtifactHierarchyControls({
  artifact,
  onMoveDown,
  onMoveGroupByOffset,
  onMoveIn,
  onMoveOut,
  onMoveUp,
}: {
  artifact: GenericArtifact;
  onMoveDown?: () => void;
  onMoveGroupByOffset?: (offset: -1 | 1) => void;
  onMoveIn?: () => void;
  onMoveOut?: () => void;
  onMoveUp?: () => void;
}) {
  const handleKeyboardMove = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!(event.metaKey || event.ctrlKey)) {
      return;
    }
    const groupMove = (offset: -1 | 1) =>
      event.shiftKey && onMoveGroupByOffset
        ? () => onMoveGroupByOffset(offset)
        : undefined;
    const moves: Record<string, (() => void) | undefined> = {
      ArrowDown: groupMove(1) ?? onMoveDown,
      ArrowLeft: onMoveOut,
      ArrowRight: onMoveIn,
      ArrowUp: groupMove(-1) ?? onMoveUp,
    };
    const move = Object.hasOwn(moves, event.key) ? moves[event.key] : undefined;
    if (!move) {
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      move();
    }
  };

  return (
    <ListRowDragHandle
      onKeyDown={handleKeyboardMove}
      rowLabel={artifact.slug || artifact.title}
    />
  );
}
