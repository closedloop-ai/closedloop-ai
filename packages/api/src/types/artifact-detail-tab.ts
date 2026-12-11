export const ArtifactDetailTab = {
  Artifact: "artifact",
  Details: "details",
  Sessions: "sessions",
  Activity: "activity",
  Components: "components",
} as const;
export type ArtifactDetailTab =
  (typeof ArtifactDetailTab)[keyof typeof ArtifactDetailTab];
