import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { normalizeSessionStatus } from "@repo/api/src/types/session-status";
import { Prisma, type PrismaClient } from "@repo/database";
import {
  BranchListEnrichmentRead,
  reportBranchListEnrichmentFailedOpen,
} from "@/app/branches/branch-list-enrichment";

type SessionModelReadClient = Pick<PrismaClient, "$queryRaw">;

type SessionModelRow = {
  artifactId: string;
  model: string | null;
  status?: string;
};

export async function attachSessionPrimaryModels(
  db: SessionModelReadClient,
  organizationId: string,
  sessions: BranchPageDetail["sessions"]
): Promise<void> {
  const sessionIds = [...new Set(sessions.map((session) => session.sessionId))];
  if (sessionIds.length === 0) {
    return;
  }
  const rows = await db.$queryRaw<SessionModelRow[]>(Prisma.sql`
    SELECT session.artifact_id AS "artifactId", session.model, artifact.status
    FROM session_detail session
    JOIN artifacts artifact ON artifact.id = session.artifact_id
    WHERE session.organization_id = ${organizationId}::uuid
      AND session.artifact_id = ANY(${sessionIds}::uuid[])`);
  const detailsBySessionId = new Map(rows.map((row) => [row.artifactId, row]));
  for (const session of sessions) {
    const detail = detailsBySessionId.get(session.sessionId);
    if (detail?.model) {
      session.primaryModel = detail.model;
    }
    if (detail?.status !== undefined) {
      session.status = normalizeSessionStatus(detail.status);
    }
  }
}

export async function attachSessionPrimaryModelsFailingOpen(
  db: SessionModelReadClient,
  organizationId: string,
  sessions: BranchPageDetail["sessions"]
): Promise<void> {
  try {
    await attachSessionPrimaryModels(db, organizationId, sessions);
  } catch (error) {
    reportBranchListEnrichmentFailedOpen(
      BranchListEnrichmentRead.SessionModel,
      error,
      { organizationId, sessionCount: sessions.length }
    );
  }
}
