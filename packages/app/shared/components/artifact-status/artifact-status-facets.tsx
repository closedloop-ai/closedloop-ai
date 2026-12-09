"use client";

import type {
  ArtifactStatusFacetProps,
  ArtifactStatusFacetVariant,
} from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { StatusAppearanceIcon } from "@repo/design-system/components/ui/status-icon-primitives";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import { useArtifactStatusPresentation } from "./artifact-status-presentation";

export function ArtifactStatusFacetMark({
  facet,
  variant,
}: ArtifactStatusFacetProps) {
  const { description, label, mark } = useArtifactStatusPresentation(facet);
  return (
    <span className="inline-flex items-center gap-1.5">
      {ARTIFACT_STATUS_FACET_DRAWS_MARK[variant] ? (
        <StatusAppearanceIcon
          appearance={mark.appearance}
          aria-hidden="true"
          label={label}
          size={16}
        />
      ) : null}
      <ToneLabel
        className={facetLabelClass(variant)}
        title={description}
        variant={mark.tone}
      >
        {label}
      </ToneLabel>
    </span>
  );
}

const ARTIFACT_STATUS_FACET_LABEL_CLASS: Readonly<
  Record<ArtifactStatusFacetVariant, string | undefined>
> = Object.freeze({
  [ArtifactStatusVariant.FilterOption]: undefined,
  [ArtifactStatusVariant.BulkOption]: undefined,
  [ArtifactStatusVariant.BoardLane]: "text-sm",
});

function facetLabelClass(
  variant: ArtifactStatusFacetVariant
): string | undefined {
  if (Object.hasOwn(ARTIFACT_STATUS_FACET_LABEL_CLASS, variant)) {
    return ARTIFACT_STATUS_FACET_LABEL_CLASS[variant];
  }
  return undefined;
}

const ARTIFACT_STATUS_FACET_DRAWS_MARK: Readonly<
  Record<ArtifactStatusFacetVariant, boolean>
> = Object.freeze({
  [ArtifactStatusVariant.FilterOption]: false,
  [ArtifactStatusVariant.BulkOption]: true,
  [ArtifactStatusVariant.BoardLane]: true,
});
