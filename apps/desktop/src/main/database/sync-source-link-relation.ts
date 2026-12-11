import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";

const ARTIFACT_REF_RELATION_VALUES = new Set<string>(
  Object.values(ArtifactRefRelation)
);

export function toArtifactRefRelation(
  value: string | null
): ArtifactRefRelation | undefined {
  return value !== null && ARTIFACT_REF_RELATION_VALUES.has(value)
    ? (value as ArtifactRefRelation)
    : undefined;
}
