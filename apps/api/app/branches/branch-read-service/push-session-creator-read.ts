import { ArtifactType, type PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { SESSION_USAGE_BRANCH_ID_CHUNK_SIZE } from "./session-usage-link-read";

export type PushSessionCreatorClient = Pick<PrismaClient, "artifact">;

export async function readPushSessionCreators(
  db: PushSessionCreatorClient,
  organizationId: string,
  sessionIds: readonly string[]
): Promise<Map<string, string | null>> {
  const chunks = await Promise.all(
    chunksOf([...new Set(sessionIds)], SESSION_USAGE_BRANCH_ID_CHUNK_SIZE).map(
      (ids) =>
        db.artifact.findMany({
          where: {
            organizationId,
            type: ArtifactType.SESSION,
            id: { in: ids },
          },
          select: { id: true, createdById: true },
        })
    )
  );
  return new Map(chunks.flat().map((row) => [row.id, row.createdById]));
}
