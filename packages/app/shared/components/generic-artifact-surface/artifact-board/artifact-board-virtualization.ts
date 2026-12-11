import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

export const ARTIFACT_BOARD_LANE_VIRTUALIZATION_THRESHOLD = 16;
export const ARTIFACT_BOARD_CARD_VIRTUALIZATION_THRESHOLD = 40;

export const ARTIFACT_BOARD_LANE_OVERSCAN = 2;
export const ARTIFACT_BOARD_CARD_OVERSCAN = 4;

export const ARTIFACT_BOARD_CARD_ESTIMATE_PX = 152;

export function artifactBoardPinnedIds(input: {
  activeRootId: string | null;
  destinationRootId: string | undefined;
  focusedRootId: string | null;
  selectedIds: readonly string[];
}): ReadonlySet<string> {
  const pinned = new Set(input.selectedIds);
  if (input.activeRootId) {
    pinned.add(input.activeRootId);
  }
  if (input.focusedRootId) {
    pinned.add(input.focusedRootId);
  }
  if (input.destinationRootId) {
    pinned.add(input.destinationRootId);
  }
  return pinned;
}

export function shouldVirtualizeArtifactBoardLanes(count: number): boolean {
  return count > ARTIFACT_BOARD_LANE_VIRTUALIZATION_THRESHOLD;
}

export function shouldVirtualizeArtifactBoardCards(count: number): boolean {
  return count > ARTIFACT_BOARD_CARD_VIRTUALIZATION_THRESHOLD;
}

export function artifactBoardPinnedIndexes(
  ids: readonly string[],
  pinnedIds: ReadonlySet<string>
): number[] {
  const indexes: number[] = [];
  for (const [index, id] of ids.entries()) {
    if (pinnedIds.has(id)) {
      indexes.push(index);
    }
  }
  return indexes;
}

export function artifactBoardPinnedRange(
  range: Range,
  pinnedIndexes: readonly number[]
): number[] {
  const indexes = new Set(defaultRangeExtractor(range));
  for (const index of pinnedIndexes) {
    if (index >= 0 && index < range.count) {
      indexes.add(index);
    }
  }
  return [...indexes].sort((left, right) => left - right);
}
