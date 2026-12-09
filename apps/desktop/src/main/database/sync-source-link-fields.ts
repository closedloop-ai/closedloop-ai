import type { Priority } from "@repo/api/src/types/common";
import {
  ArtifactRefRelation,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import type { SqliteArtifactLinkRow } from "./db-row-types.js";

export function toSessionPrRelationType(
  relation: string | null
): SessionPrRelationType {
  if (relation === ArtifactRefRelation.Created) {
    return SessionPrRelationType.Created;
  }
  if (relation === ArtifactRefRelation.Reviewed) {
    return SessionPrRelationType.Reviewed;
  }
  return SessionPrRelationType.Referenced;
}

export function resolveLinkObservedAt(
  link: SqliteArtifactLinkRow
): string | undefined {
  return (
    link.link_observed_at ??
    link.artifact_observed_at ??
    link.artifact_last_seen_at ??
    undefined
  );
}

export function branchRefPriorityField(priority: Priority | null): {
  priority?: Priority;
} {
  return priority ? { priority } : {};
}
