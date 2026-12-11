"use client";

import type { DragEndEvent } from "@dnd-kit/core";
import { MovePosition } from "@repo/api/src/types/project-artifact-move";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { DisplayGroup } from "@repo/app/documents/components/table/document-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import { resolveDragMove } from "@repo/app/documents/components/table/rank-drag-helpers";
import {
  getRankInteractionMode,
  RankInteractionMode,
  type SortKey,
} from "@repo/app/documents/components/table/sort-keys";
import type { GroupByMode } from "@repo/app/documents/lib/group-by";
import { useMoveArtifact } from "@repo/app/projects/hooks/use-project-tree";

type UseStackRankingInput = {
  enabled?: boolean;
  projectId: string | undefined;
  filterCategory: FilterCategory;
  sortBy: SortKey | null;
  groupBy: GroupByMode;
  isGroupedView: boolean;
  groups: DisplayGroup[];
  flatItems: DocumentRowItem[];
  renderedItems: DocumentRowItem[];
};

type UseStackRankingResult = {
  rankInteractionMode: RankInteractionMode | undefined;
  isDndEnabled: boolean;
  rankItemIds: string[];
  isRankableMenuItem: (item: DocumentRowItem) => boolean;
  moveToTop: (item: DocumentRowItem) => void;
  moveToBottom: (item: DocumentRowItem) => void;
  handleDragEnd: (event: DragEndEvent) => void;
};

export function useStackRanking(
  input: UseStackRankingInput
): UseStackRankingResult {
  const {
    projectId,
    filterCategory,
    sortBy,
    groupBy,
    isGroupedView,
    groups,
    flatItems,
    renderedItems,
    enabled = true,
  } = input;

  const isRankSurface = enabled && !!projectId && filterCategory === "all";
  const rankInteractionMode: RankInteractionMode | undefined = isRankSurface
    ? getRankInteractionMode(sortBy, groupBy)
    : undefined;
  const isDndEnabled =
    isRankSurface && rankInteractionMode === RankInteractionMode.Enabled;

  const moveArtifactMutation = useMoveArtifact(projectId ?? "");

  const rankItemIds = resolveRankItemIds({
    isDndEnabled,
    isGroupedView,
    groups,
    flatItems,
  });
  const rankableRootIds = new Set(rankItemIds);

  function moveToTop(item: DocumentRowItem) {
    if (!isDndEnabled) {
      return;
    }
    moveArtifactMutation.mutate({
      artifactId: item.data.id,
      position: MovePosition.Top,
    });
  }

  function moveToBottom(item: DocumentRowItem) {
    if (!isDndEnabled) {
      return;
    }
    moveArtifactMutation.mutate({
      artifactId: item.data.id,
      position: MovePosition.Bottom,
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    if (!isDndEnabled) {
      return;
    }
    const move = resolveDragMove(event, renderedItems);
    if (!move) {
      return;
    }
    moveArtifactMutation.mutate(move);
  }

  return {
    rankInteractionMode,
    isDndEnabled,
    rankItemIds,
    isRankableMenuItem: (item) => isRankableMenuItem(item, rankableRootIds),
    moveToTop,
    moveToBottom,
    handleDragEnd,
  };
}

function resolveRankItemIds(input: {
  isDndEnabled: boolean;
  isGroupedView: boolean;
  groups: DisplayGroup[];
  flatItems: DocumentRowItem[];
}): string[] {
  if (!input.isDndEnabled) {
    return [];
  }
  if (input.isGroupedView) {
    return input.groups.map((g) => g.root.data.id);
  }
  return input.flatItems.map((i) => i.data.id);
}

function isRankableMenuItem(
  item: DocumentRowItem,
  rankableRootIds: ReadonlySet<string>
): boolean {
  if (item.kind === "project") {
    return false;
  }
  return rankableRootIds.has(item.data.id);
}
