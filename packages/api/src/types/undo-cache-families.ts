import { UndoMutationKind } from "./undo-command.ts";

export const UndoCacheFamily = {
  ArtifactViews: "artifact_views",
  ArtifactPlacementViews: "artifact_placement_views",
  ArtifactActivityFeed: "artifact_activity_feed",
  TagViews: "tag_views",
  FavoriteViews: "favorite_views",
} as const;
export type UndoCacheFamily =
  (typeof UndoCacheFamily)[keyof typeof UndoCacheFamily];

const ARTIFACT_VIEWS = [UndoCacheFamily.ArtifactViews] as const;
const TAG_VIEWS = [UndoCacheFamily.TagViews] as const;
const ARTIFACT_FIELD_VIEWS = [
  UndoCacheFamily.ArtifactViews,
  UndoCacheFamily.ArtifactActivityFeed,
] as const;

export const UNDO_MUTATION_CACHE_FAMILIES = {
  [UndoMutationKind.ArtifactStatusChange]: ARTIFACT_FIELD_VIEWS,
  [UndoMutationKind.ArtifactPriorityChange]: ARTIFACT_FIELD_VIEWS,
  [UndoMutationKind.ArtifactAssigneeChange]: ARTIFACT_FIELD_VIEWS,
  [UndoMutationKind.ArtifactTagApply]: TAG_VIEWS,
  [UndoMutationKind.ArtifactTagRemove]: TAG_VIEWS,
  [UndoMutationKind.ArtifactBulkStatusChange]: [
    UndoCacheFamily.ArtifactPlacementViews,
  ],
  [UndoMutationKind.ArtifactBulkTagApply]: TAG_VIEWS,
  [UndoMutationKind.ArtifactBulkTagRemove]: TAG_VIEWS,
  [UndoMutationKind.ArtifactBulkDelete]: ARTIFACT_VIEWS,
  [UndoMutationKind.ArtifactMerge]: ARTIFACT_VIEWS,
  [UndoMutationKind.ArtifactFavoriteChange]: [
    UndoCacheFamily.ArtifactViews,
    UndoCacheFamily.FavoriteViews,
  ],
  [UndoMutationKind.ArtifactProjectChange]: [
    UndoCacheFamily.ArtifactPlacementViews,
  ],
  [UndoMutationKind.ProjectStatusChange]: ARTIFACT_VIEWS,
  [UndoMutationKind.ProjectPriorityChange]: ARTIFACT_VIEWS,
  [UndoMutationKind.ProjectAssigneeChange]: ARTIFACT_VIEWS,
  [UndoMutationKind.ProjectFavoriteChange]: ARTIFACT_VIEWS,
  [UndoMutationKind.SessionPriorityChange]: ARTIFACT_VIEWS,
  [UndoMutationKind.BranchPriorityChange]: ARTIFACT_VIEWS,
} as const satisfies Record<UndoMutationKind, readonly UndoCacheFamily[]>;

export function undoCacheFamiliesFor(
  kind: UndoMutationKind
): readonly UndoCacheFamily[] {
  return UNDO_MUTATION_CACHE_FAMILIES[kind];
}
