"use client";

import type {
  ArtifactStatusDisplayProps,
  ArtifactStatusEditorProps,
  ArtifactStatusSingleSubjectEditSurface,
} from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusEditor } from "./artifact-status-editor";
import { ArtifactStatusFacetMark } from "./artifact-status-facets";
import { ArtifactStatusMark } from "./artifact-status-marks";

export type ArtifactStatusProps<
  S extends ArtifactStatusSingleSubjectEditSurface,
> = ArtifactStatusDisplayProps | ArtifactStatusEditorProps<S>;

export function ArtifactStatus<
  S extends ArtifactStatusSingleSubjectEditSurface,
>(props: ArtifactStatusProps<S>) {
  switch (props.variant) {
    case ArtifactStatusVariant.Editor:
      return <ArtifactStatusEditor {...props} />;
    case ArtifactStatusVariant.FilterOption:
    case ArtifactStatusVariant.BulkOption:
    case ArtifactStatusVariant.BoardLane:
      return (
        <ArtifactStatusFacetMark facet={props.facet} variant={props.variant} />
      );
    case ArtifactStatusVariant.Display:
    case ArtifactStatusVariant.Icon:
    case ArtifactStatusVariant.Badge:
    case ArtifactStatusVariant.CompactCell:
    case ArtifactStatusVariant.DetailField:
      return <ArtifactStatusMark variant={props.variant} view={props.view} />;
    default: {
      const unhandled: never = props;
      return unhandled;
    }
  }
}
