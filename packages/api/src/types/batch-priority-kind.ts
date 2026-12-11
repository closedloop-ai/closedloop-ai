import { ArtifactBulkKind } from "./artifact-bulk-action.ts";

export const BatchPriorityArtifactKind = {
  Document: ArtifactBulkKind.Document,
  Session: ArtifactBulkKind.Session,
  Branch: ArtifactBulkKind.Branch,
} as const;
export type BatchPriorityArtifactKind =
  (typeof BatchPriorityArtifactKind)[keyof typeof BatchPriorityArtifactKind];
