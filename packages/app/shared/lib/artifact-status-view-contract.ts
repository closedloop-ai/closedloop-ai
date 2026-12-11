import type { NormalizedArtifactStatus } from "@repo/api/src/types/artifact-status";
import type {
  ArtifactStatusCapability,
  ArtifactStatusCommitFor,
  ArtifactStatusEditSurface,
  ArtifactStatusGroupedEditSurface,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";

export const ArtifactStatusVariant = {
  Display: "display",
  Icon: "icon",
  Badge: "badge",
  CompactCell: "compact_cell",
  Editor: "editor",
  FilterOption: "filter_option",
  BulkOption: "bulk_option",
  BoardLane: "board_lane",
  DetailField: "detail_field",
} as const;
export type ArtifactStatusVariant =
  (typeof ArtifactStatusVariant)[keyof typeof ArtifactStatusVariant];

export type ArtifactStatusFacet = Readonly<{
  normalized: NormalizedArtifactStatus;
  raw: string | null;
  vocabulary: ArtifactStatusVocabulary;
}>;

export type ArtifactStatusView = ArtifactStatusFacet &
  Readonly<{ artifactId: string }>;

export type ArtifactStatusFacetVariant =
  | typeof ArtifactStatusVariant.FilterOption
  | typeof ArtifactStatusVariant.BulkOption
  | typeof ArtifactStatusVariant.BoardLane;

export type ArtifactStatusRowVariant = Exclude<
  ArtifactStatusVariant,
  ArtifactStatusFacetVariant | typeof ArtifactStatusVariant.Editor
>;

export type ArtifactStatusRowProps = Readonly<{
  view: ArtifactStatusView;
  variant: ArtifactStatusRowVariant;
}>;

export type ArtifactStatusFacetProps = Readonly<{
  facet: ArtifactStatusFacet;
  variant: ArtifactStatusFacetVariant;
}>;

export type ArtifactStatusDisplayProps =
  | ArtifactStatusRowProps
  | ArtifactStatusFacetProps;

export type ArtifactStatusEditorProps<
  S extends ArtifactStatusSingleSubjectEditSurface,
> = Readonly<{
  variant: typeof ArtifactStatusVariant.Editor;
  view: ArtifactStatusView;
  capability: ArtifactStatusCapability;
  surface: S;
  onCommit: (commit: ArtifactStatusCommitFor<S>) => void;
  onCancel?: () => void;
  ariaLabel?: string;
  triggerId?: string;
  triggerVariant?: typeof ArtifactStatusVariant.Icon;
  triggerClassName?: string;
  numberShortcuts?: boolean;
}>;

export type ArtifactStatusSingleSubjectEditSurface = Exclude<
  ArtifactStatusEditSurface,
  ArtifactStatusGroupedEditSurface
>;
