import { Harness } from "@repo/api/src/types/agent-component";
import {
  DataSyncLevel,
  dataSyncLevelAllowsTranscripts,
} from "@repo/api/src/types/data-sync-level";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { Prisma, type SessionTranscript, withDb } from "@repo/database";
import { readPersistedDataSyncLevel } from "./service/data-sync-level-integrity";
import { canonicalSessionIdOf } from "./service/logical-session-fold";
import type { TranscriptAvailabilityInput } from "./transcript-availability";

export type TranscriptCopySession = {
  artifactId: string;
  canonicalCopyId: string | null;
  mergedLastActivityAt: Date | null;
  ownerId: string | null;
  dataSyncLevel: string | null;
};

type CopyTranscript = TranscriptAvailabilityInput &
  Pick<
    SessionTranscript,
    | "fileKey"
    | "objectStorageKey"
    | "storedEtag"
    | "rawSha256"
    | "rawByteSize"
    | "syncedByteOffset"
    | "permanentFailureReason"
    | "computeTargetId"
    | "externalSessionId"
  >;

type ArchiveRow = CopyTranscript & { requestedId: string };

type RequestedSession = { artifactId: string; canonicalId: string | null };

/** A canonical row has a merged timestamp only when another copy exists. */
export function archiveCopyGroupHint(
  session: Pick<
    TranscriptCopySession,
    "artifactId" | "canonicalCopyId" | "mergedLastActivityAt"
  >
): string | null {
  return session.canonicalCopyId == null && session.mergedLastActivityAt == null
    ? null
    : canonicalSessionIdOf(session);
}

/** An absent copy group or unknown consent keeps the original target-only read. */
export function archiveFallbackGroup(
  organizationId: string,
  session: TranscriptCopySession
): string | null {
  const group = archiveCopyGroupHint(session);
  if (!(session.ownerId && group)) {
    return null;
  }
  const level = readPersistedDataSyncLevel(session.dataSyncLevel, {
    organizationId,
    sessionId: session.artifactId,
  });
  return level !== undefined && dataSyncLevelAllowsTranscripts(level)
    ? group
    : null;
}

/** One query per existing transcript-read batch, including eligible fallback files. */
export async function readTranscriptCopyRows(
  organizationId: string,
  sessions: readonly RequestedSession[],
  fileKey?: string
): Promise<Map<string, CopyTranscript[]>> {
  const values = sessions.map(
    ({ artifactId, canonicalId }) =>
      Prisma.sql`(${artifactId}::uuid, ${canonicalId}::uuid)`
  );
  const byArtifact = new Map<string, CopyTranscript[]>();
  const rows = await readArchiveCandidates(organizationId, values, fileKey);
  for (const { requestedId, ...row } of rows) {
    const group = byArtifact.get(requestedId) ?? [];
    group.push(row);
    byArtifact.set(requestedId, group);
  }
  return byArtifact;
}

function readArchiveCandidates(
  organizationId: string,
  values: Prisma.Sql[],
  fileKey?: string
) {
  const full = DataSyncLevel.Full;
  const uploaded = TranscriptUploadStatus.Uploaded;
  // Archive identity predates the SessionDetail foreign key. Resolve files by
  // target and session, preferring the requested copy's readable bytes.
  return withDb(
    (db) => db.$queryRaw<ArchiveRow[]>`
    WITH requested_group (artifact_id, canonical_id) AS (VALUES ${Prisma.join(values)})
    SELECT requested.artifact_id AS "requestedId",
      file.file_key AS "fileKey",
      file.object_storage_key AS "objectStorageKey",
      file.stored_etag AS "storedEtag",
      file.raw_sha256 AS "rawSha256",
      file.raw_byte_size AS "rawByteSize",
      file.synced_byte_offset AS "syncedByteOffset",
      file.permanent_failure_reason AS "permanentFailureReason",
      file.upload_status AS "uploadStatus",
      file.uploaded_at AS "uploadedAt",
      file.last_observed_at AS "lastObservedAt",
      file.compute_target_id AS "computeTargetId",
      file.external_session_id AS "externalSessionId"
    FROM requested_group AS group_key
    JOIN session_detail AS requested ON requested.artifact_id = group_key.artifact_id
      AND requested.organization_id = ${organizationId}::uuid
    JOIN artifacts AS requester ON requester.id = requested.artifact_id
      AND requester.organization_id = requested.organization_id
    CROSS JOIN LATERAL (
      SELECT DISTINCT ON (candidate.file_key) candidate.*
      FROM (
        SELECT own.*, CASE
          WHEN own.upload_status = ${uploaded} AND own.uploaded_at IS NOT NULL THEN 0
          ELSE 2
        END AS priority
        FROM session_transcript AS own
        WHERE own.organization_id = requested.organization_id
          AND own.compute_target_id = requested.compute_target_id
          AND own.external_session_id = requested.external_session_id
          ${fileKey ? Prisma.sql`AND own.file_key = ${fileKey}` : Prisma.empty}
        UNION ALL
        SELECT archive.*, 1 AS priority
        FROM session_detail AS sibling
        JOIN compute_targets AS origin ON origin.id = requested.compute_target_id
          AND origin.organization_id = requested.organization_id
          AND origin.user_id = requester.created_by_id
          AND NOT origin.is_cloud_sentinel
        JOIN artifacts AS sibling_artifact ON sibling_artifact.id = sibling.artifact_id
          AND sibling_artifact.organization_id = requested.organization_id
          AND sibling_artifact.created_by_id = requester.created_by_id
        JOIN compute_targets AS device ON device.id = sibling.compute_target_id
          AND device.organization_id = requested.organization_id
          AND device.user_id = requester.created_by_id
          AND NOT device.is_cloud_sentinel
        JOIN session_transcript AS archive ON archive.organization_id = requested.organization_id
          AND archive.compute_target_id = sibling.compute_target_id
          AND archive.external_session_id = sibling.external_session_id
          AND (
            archive.source_harness = sibling.harness
            OR (
              sibling.harness = ${Harness.Claude}
              AND archive.source_harness IN ('claude_code', 'claude-code')
            )
          )
          AND archive.upload_status = ${uploaded}
          AND archive.uploaded_at IS NOT NULL
          ${fileKey ? Prisma.sql`AND archive.file_key = ${fileKey}` : Prisma.empty}
        WHERE group_key.canonical_id IS NOT NULL
          AND COALESCE(requested.canonical_copy_id, requested.artifact_id) = group_key.canonical_id
          AND requested.data_sync_level = ${full}
          AND (sibling.artifact_id = group_key.canonical_id OR sibling.canonical_copy_id = group_key.canonical_id)
          AND sibling.artifact_id <> requested.artifact_id
          AND sibling.organization_id = requested.organization_id
          AND sibling.external_session_id = requested.external_session_id
          AND sibling.harness = requested.harness
          AND sibling.data_sync_level = ${full}
          AND NOT EXISTS (
            SELECT 1 FROM session_transcript AS readable_own
            WHERE readable_own.organization_id = requested.organization_id
              AND readable_own.compute_target_id = requested.compute_target_id
              AND readable_own.external_session_id = requested.external_session_id
              AND readable_own.file_key = archive.file_key
              AND readable_own.upload_status = ${uploaded}
              AND readable_own.uploaded_at IS NOT NULL
          )
      ) AS candidate
      ORDER BY candidate.file_key, candidate.priority, candidate.compute_target_id, candidate.id
    ) AS file
    ORDER BY requested.artifact_id, file.file_key
  `
  );
}
