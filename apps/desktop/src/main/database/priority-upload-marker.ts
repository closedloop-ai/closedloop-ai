import type { PriorityUploadClaim } from "../agent-sync/priority-upload-claims.js";
import { PriorityUploadProjection } from "../agent-sync/priority-upload-projection.js";
import { ArtifactKind } from "../enrichment/identity-key.js";
import type { DesktopPrisma } from "./prisma-client.js";

export function priorityColumnSql(
  tableAlias: string | null,
  projection: PriorityUploadProjection = PriorityUploadProjection.Stored
): string {
  const prefix = tableAlias ? `${tableAlias}.` : "";
  const expressions: Record<PriorityUploadProjection, string> = {
    [PriorityUploadProjection.Stored]: `${prefix}priority`,
    [PriorityUploadProjection.PendingUpload]: `CASE WHEN ${prefix}priority_upload_pending = 1 THEN ${prefix}priority END`,
  };
  return expressions[projection];
}

export function settlePriorityUploads(
  prisma: DesktopPrisma,
  claims: readonly PriorityUploadClaim[]
): Promise<void> {
  if (claims.length === 0) {
    return Promise.resolve();
  }
  return prisma.write((writer) =>
    writer.$transaction(async (client) => {
      for (const claim of claims) {
        if (claim.priority) {
          await client.session.updateMany({
            where: {
              id: claim.sessionId,
              priority: claim.priority,
              priorityUploadPending: 1,
            },
            data: { priorityUploadPending: 0 },
          });
        }
        for (const branch of claim.branches) {
          await client.artifact.updateMany({
            where: {
              kind: ArtifactKind.Branch,
              repoFullName: branch.repositoryFullName,
              branchName: branch.branchName,
              priority: branch.priority,
              priorityUploadPending: 1,
            },
            data: { priorityUploadPending: 0 },
          });
        }
      }
    })
  );
}
