import { ArtifactStatusEditSurface } from "./artifact-status-contract.ts";
import { Priority } from "./common.ts";

const PRIORITY_MEMBERS: Readonly<Record<Priority, true>> = {
  [Priority.Low]: true,
  [Priority.Medium]: true,
  [Priority.High]: true,
  [Priority.Urgent]: true,
};

export function isPriority(value: unknown): value is Priority {
  return typeof value === "string" && Object.hasOwn(PRIORITY_MEMBERS, value);
}

const PRIORITY_EDIT_SURFACE_APPLICABILITY = {
  [ArtifactStatusEditSurface.Detail]: true,
  [ArtifactStatusEditSurface.InlineCell]: true,
  [ArtifactStatusEditSurface.Bulk]: true,
  [ArtifactStatusEditSurface.Board]: false,
  [ArtifactStatusEditSurface.RowAction]: false,
} as const satisfies Readonly<Record<ArtifactStatusEditSurface, boolean>>;

export type ArtifactPriorityEditSurface = {
  [K in ArtifactStatusEditSurface]: (typeof PRIORITY_EDIT_SURFACE_APPLICABILITY)[K] extends true
    ? K
    : never;
}[ArtifactStatusEditSurface];

export function isArtifactPriorityEditSurface(
  value: ArtifactStatusEditSurface
): value is ArtifactPriorityEditSurface {
  return PRIORITY_EDIT_SURFACE_APPLICABILITY[value];
}

export const ARTIFACT_PRIORITY_EDIT_SURFACE_VALUES: readonly ArtifactPriorityEditSurface[] =
  Object.values(ArtifactStatusEditSurface).filter(
    isArtifactPriorityEditSurface
  );

export const ArtifactPriorityCommitResult = {
  Committed: "committed",
} as const;
export type ArtifactPriorityCommitResult =
  (typeof ArtifactPriorityCommitResult)[keyof typeof ArtifactPriorityCommitResult];
