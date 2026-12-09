import {
  DISPLAYED_ARTIFACT_STATUS,
  UNKNOWN_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  type ArtifactStatus,
  DOCUMENT_STATUS_OPTIONS,
  type DocumentType,
  ISSUE_STATUS_OPTIONS,
} from "@repo/api/src/types/document";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";

export type ArtifactStatusFacetValue =
  | ArtifactStatus
  | typeof DISPLAYED_ARTIFACT_STATUS.Unknown;

const KNOWN_ARTIFACT_STATUSES = new Set<string>([
  ...DOCUMENT_STATUS_OPTIONS,
  ...ISSUE_STATUS_OPTIONS,
]);

export function artifactStatusFacetValue(
  documentType: DocumentType,
  rawStatus: string | null | undefined
): ArtifactStatusFacetValue | null {
  if (rawStatus == null) {
    return null;
  }
  const facet = documentStatusFacet(documentType, rawStatus);
  if (facet.normalized === UNKNOWN_ARTIFACT_STATUS) {
    return DISPLAYED_ARTIFACT_STATUS.Unknown;
  }
  return isArtifactStatus(rawStatus)
    ? rawStatus
    : DISPLAYED_ARTIFACT_STATUS.Unknown;
}

export function isArtifactStatusFacetValue(
  value: unknown
): value is ArtifactStatusFacetValue {
  return value === DISPLAYED_ARTIFACT_STATUS.Unknown || isArtifactStatus(value);
}

export function isArtifactStatus(value: unknown): value is ArtifactStatus {
  return typeof value === "string" && KNOWN_ARTIFACT_STATUSES.has(value);
}
