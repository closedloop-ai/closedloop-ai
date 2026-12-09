"use client";

import type { ArtifactStatusDetail } from "@repo/api/src/types/artifact-status";
import {
  DISPLAYED_ARTIFACT_STATUS,
  UNKNOWN_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { useArtifactStatusDisplay } from "@repo/app/shared/hooks/use-artifact-status-display";
import type { ArtifactStatusMark } from "@repo/app/shared/lib/artifact-status-appearance";
import {
  artifactStatusDetailBelongsTo,
  resolveArtifactStatusMark,
} from "@repo/app/shared/lib/artifact-status-appearance";
import type { ArtifactStatusFacet } from "@repo/app/shared/lib/artifact-status-view-contract";

export type ArtifactStatusPresentation = Readonly<{
  mark: ArtifactStatusMark;
  label: string;
  rootLabel: string;
  detailLabel?: string;
  accessibleName: string;
  description?: string;
}>;

export function artifactStatusLabel(facet: ArtifactStatusFacet): string {
  const detail = effectiveArtifactStatusDetail(facet);
  if (detail != null && Object.hasOwn(ARTIFACT_STATUS_DETAIL_LABELS, detail)) {
    return ARTIFACT_STATUS_DETAIL_LABELS[detail];
  }

  const { root } = facet.normalized;
  if (Object.hasOwn(ARTIFACT_STATUS_DISPLAY_LABELS, root)) {
    return ARTIFACT_STATUS_DISPLAY_LABELS[root];
  }

  return ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Unknown];
}

export function artifactStatusFullLabel(facet: ArtifactStatusFacet): string {
  const rootLabel = artifactStatusRootLabel(facet);
  const detailLabel = artifactStatusDetailLabel(facet);
  return detailLabel ? `${rootLabel}, ${detailLabel}` : rootLabel;
}

export function useArtifactStatusPresentation(
  facet: ArtifactStatusFacet
): ArtifactStatusPresentation {
  const unknownStatus = useArtifactStatusDisplay();
  const label = artifactStatusLabel(facet);
  const rootLabel = artifactStatusRootLabel(facet);
  const detailLabel = artifactStatusDetailLabel(facet);
  const accessibleName = artifactStatusFullLabel(facet);
  const mark = resolveArtifactStatusMark({
    ...facet,
    normalized: { root: facet.normalized.root },
  });

  if (isUnrecognizedArtifactStatus(facet) && unknownStatus != null) {
    return {
      accessibleName: unknownStatus.accessibleName,
      description: unknownStatus.tooltip,
      detailLabel,
      label,
      mark,
      rootLabel,
    };
  }

  return { accessibleName, detailLabel, label, mark, rootLabel };
}

function artifactStatusRootLabel(facet: ArtifactStatusFacet): string {
  const { root } = facet.normalized;
  if (Object.hasOwn(ARTIFACT_STATUS_DISPLAY_LABELS, root)) {
    return ARTIFACT_STATUS_DISPLAY_LABELS[root];
  }
  return ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Unknown];
}

function artifactStatusDetailLabel(
  facet: ArtifactStatusFacet
): string | undefined {
  const detail = effectiveArtifactStatusDetail(facet);
  if (detail != null && Object.hasOwn(ARTIFACT_STATUS_DETAIL_LABELS, detail)) {
    return ARTIFACT_STATUS_DETAIL_LABELS[detail];
  }
  return undefined;
}

function effectiveArtifactStatusDetail(
  facet: ArtifactStatusFacet
): ArtifactStatusDetail | undefined {
  const { detail } = facet.normalized;
  if (
    detail != null &&
    artifactStatusDetailBelongsTo(detail, facet.vocabulary)
  ) {
    return detail;
  }
  return undefined;
}

function isUnrecognizedArtifactStatus(facet: ArtifactStatusFacet): boolean {
  return facet.raw != null && facet.normalized === UNKNOWN_ARTIFACT_STATUS;
}
