import { ArtifactType } from "./artifact.ts";
import { BRANCH_LIST_SERVER_PAGE_SIZE_MAX } from "./branch-list-contract.ts";
import type { ProvenanceRelationshipKind } from "./provenance-relationship.ts";

export type RelatedSessionOwner = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
};

export type RelatedSessionSummary = {
  sessionArtifactId: string;
  slug: string | null;
  name: string | null;
  status: string;
  owner: RelatedSessionOwner | null;
  kind: ProvenanceRelationshipKind;
  contributedAt: string;
};

export type RelatedSessionsResult = {
  items: RelatedSessionSummary[];
  total: number;
};

export const RELATED_SESSIONS_PAGE_ARTIFACT_CAP =
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX;

export const RELATED_SESSIONS_DISPLAY_CAP = 8;

export const RELATED_SESSIONS_BATCH_ROUTE = "/artifacts/related-sessions";

export type RelatedSessionsBatchRequest = {
  artifactIds: string[];
  sessionArtifactIds?: string[];
  sessionSearch?: string;
};

export type RelatedSessionsBatchResponse = {
  results: Record<string, RelatedSessionsResult>;
  appliedSessionArtifactIds?: string[];
  appliedSessionSearch?: string;
};

export function supportsRelatedSessionsField(type: ArtifactType): boolean {
  return type !== ArtifactType.Session;
}
