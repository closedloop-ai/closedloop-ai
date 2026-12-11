import {
  type NormalizedArtifactStatus,
  UNKNOWN_ARTIFACT_STATUS,
} from "./artifact-status.ts";
import {
  DOCUMENT_STATUS_MAPPING,
  ISSUE_STATUS_MAPPING,
} from "./artifact-status-mapping.ts";

export function artifactStatusKey(
  normalized: NormalizedArtifactStatus
): string {
  return normalized.detail ?? normalized.root;
}

const LIFECYCLE_MAPPINGS = [DOCUMENT_STATUS_MAPPING, ISSUE_STATUS_MAPPING];

export const ARTIFACT_STATUS_KEY_VALUES: readonly string[] = [
  ...new Set([
    ...LIFECYCLE_MAPPINGS.flatMap((mapping) =>
      Object.values<NormalizedArtifactStatus>(mapping).map(artifactStatusKey)
    ),
    UNKNOWN_ARTIFACT_STATUS.root,
  ]),
];

export const ARTIFACT_STATUS_ROOT_VALUES: readonly string[] = [
  ...new Set([
    ...LIFECYCLE_MAPPINGS.flatMap((mapping) =>
      Object.values<NormalizedArtifactStatus>(mapping).map(
        (normalized) => normalized.root
      )
    ),
    UNKNOWN_ARTIFACT_STATUS.root,
  ]),
];

export function documentStatusFacetKeys(
  normalized: NormalizedArtifactStatus
): readonly string[] {
  const key = artifactStatusKey(normalized);
  return key === normalized.root ? [key] : [key, normalized.root];
}
