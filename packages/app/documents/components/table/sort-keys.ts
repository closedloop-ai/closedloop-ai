import { GroupByMode } from "@repo/app/documents/lib/group-by";

export const SortKey = {
  StackRank: "stackRank",
  Title: "title",
  Type: "type",
  Updated: "updated",
  Assignee: "assignee",
  Priority: "priority",
  Status: "status",
  Slug: "slug",
} as const;
export type SortKey = (typeof SortKey)[keyof typeof SortKey];

export const SORT_KEYS: readonly SortKey[] = Object.values(SortKey);

export const RankInteractionMode = {
  Enabled: "enabled",
  Hidden: "hidden",
  DisabledGrouped: "disabledGrouped",
} as const;
export type RankInteractionMode =
  (typeof RankInteractionMode)[keyof typeof RankInteractionMode];

export function getRankInteractionMode(
  sortBy: SortKey | null,
  groupBy: GroupByMode
): RankInteractionMode {
  if (groupBy !== GroupByMode.None) {
    return RankInteractionMode.DisabledGrouped;
  }
  if (sortBy !== null && sortBy !== SortKey.StackRank) {
    return RankInteractionMode.Hidden;
  }
  return RankInteractionMode.Enabled;
}

export function shouldShowRankSlot(
  mode: RankInteractionMode | undefined
): boolean {
  return (
    mode === RankInteractionMode.Enabled ||
    mode === RankInteractionMode.DisabledGrouped
  );
}
