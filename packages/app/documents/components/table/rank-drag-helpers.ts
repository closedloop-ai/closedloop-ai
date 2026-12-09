import type { DragEndEvent } from "@dnd-kit/core";
import { MovePosition } from "@repo/api/src/types/project-artifact-move";

type IdHolder = { data: { id: string } };

export type ResolvedDragMove = {
  artifactId: string;
  position: typeof MovePosition.Before | typeof MovePosition.After;
  referenceArtifactId: string;
};

export function resolveDragMove(
  event: DragEndEvent,
  items: readonly IdHolder[]
): ResolvedDragMove | null {
  const { active, over } = event;
  if (!over || active.id === over.id) {
    return null;
  }
  const activeId = String(active.id);
  const overId = String(over.id);
  const ids = items.map((item) => item.data.id);
  const activeIndex = ids.indexOf(activeId);
  const overIndex = ids.indexOf(overId);
  if (activeIndex < 0 || overIndex < 0) {
    return null;
  }
  return {
    artifactId: activeId,
    position:
      activeIndex < overIndex ? MovePosition.After : MovePosition.Before,
    referenceArtifactId: overId,
  };
}
