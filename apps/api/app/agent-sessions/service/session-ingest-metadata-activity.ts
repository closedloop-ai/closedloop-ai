import { ArtifactType } from "@repo/api/src/types/artifact";
import type { SessionStatus } from "@repo/api/src/types/session-status";
import { Prisma, type TransactionClient } from "@repo/database";
import { captureSystemSessionStatusChange } from "@/lib/artifact-activity-recording";

export type SessionMetadataWriteSnapshot = {
  artifactId: string;
  status: string;
  afterStatus: string | null;
};

export async function writeSessionArtifactMetadata(
  tx: TransactionClient,
  input: {
    organizationId: string;
    artifactId: string | null;
    status: SessionStatus;
    name: string | null;
  }
): Promise<SessionMetadataWriteSnapshot | null> {
  if (input.artifactId === null) {
    return null;
  }
  const [row] = await tx.$queryRaw<SessionMetadataWriteSnapshot[]>(Prisma.sql`
    WITH prior AS MATERIALIZED (
      SELECT id, status
      FROM artifacts
      WHERE id = ${input.artifactId}::uuid
        AND organization_id = ${input.organizationId}::uuid
        AND type = ${ArtifactType.Session}::"ArtifactType"
      FOR NO KEY UPDATE
    ), written AS (
      UPDATE artifacts a
      SET status = ${input.status}, name = ${input.name},
          updated_at = ${new Date()}
      FROM prior
      WHERE a.id = prior.id
      RETURNING a.id, a.status
    )
    SELECT prior.id AS "artifactId", prior.status,
      written.status AS "afterStatus"
    FROM prior LEFT JOIN written ON written.id = prior.id
  `);
  if (row && row.afterStatus === null) {
    throw new Error("ingested Session metadata missing after its write");
  }
  return row ?? null;
}

export async function captureCommittedSessionMetadata(
  tx: TransactionClient,
  organizationId: string,
  snapshot: SessionMetadataWriteSnapshot | null,
  artifactId: string
): Promise<void> {
  if (!snapshot || snapshot.artifactId !== artifactId) {
    return;
  }
  if (snapshot.afterStatus === null) {
    throw new Error("ingested Session metadata missing after its write");
  }
  await captureSystemSessionStatusChange({
    tx,
    organizationId,
    artifactId,
    before: snapshot.status,
    after: snapshot.afterStatus,
  });
}
