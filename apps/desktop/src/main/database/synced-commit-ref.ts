import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import type { SyncedCommitArtifactRef } from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  COMMIT_SHA_PATTERN,
  MAX_SYNCED_COMMIT_MESSAGE_LENGTH,
} from "@repo/api/src/types/session-artifact-link";
import { validIso } from "./db-helpers.js";
import type { SqliteArtifactLinkRow } from "./db-row-types.js";
import { toArtifactRefRelation } from "./sync-source-link-relation.js";

export function buildCommitArtifactRef(
  link: SqliteArtifactLinkRow,
  repositoryFullName: string,
  relation: ArtifactRefRelation
): SyncedCommitArtifactRef | undefined {
  const sha = toSyncedCommitSha(link.sha);
  if (
    !(link.branch_name && sha) ||
    link.branch_name.length > BRANCH_NAME_MAX_LENGTH
  ) {
    return undefined;
  }
  const committedAt = toSyncedCommitTimestamp(link.artifact_committed_at);
  return {
    kind: ArtifactRefTargetKind.Commit,
    repositoryFullName,
    branchName: link.branch_name,
    sha,
    method: link.method,
    relation,
    ...(link.title
      ? { message: link.title.slice(0, MAX_SYNCED_COMMIT_MESSAGE_LENGTH) }
      : {}),
    ...(committedAt ? { committedAt } : {}),
  };
}

function toSyncedCommitTimestamp(value: string | null): string | undefined {
  return validIso(value?.trim()) ?? undefined;
}

function toSyncedCommitSha(value: string | null): string | undefined {
  if (!value) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  return COMMIT_SHA_PATTERN.test(normalized) ? normalized : undefined;
}

/**
 * A stored commit link's wire refs: its own relation, `created` when it has
 * none, and no ref when {@link buildCommitArtifactRef} cannot emit one.
 */
export function storedCommitArtifactRefs(
  link: SqliteArtifactLinkRow,
  repositoryFullName: string
): SyncedCommitArtifactRef[] {
  const ref = buildCommitArtifactRef(
    link,
    repositoryFullName,
    toArtifactRefRelation(link.relation) ?? ArtifactRefRelation.Created
  );
  return ref ? [ref] : [];
}
