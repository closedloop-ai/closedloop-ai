import { ArtifactSubtype } from "@repo/api/src/types/artifact";
import { type Artifact, type ArtifactType, withDb } from "@repo/database";

export const artifactService = {
  findById(id: string, organizationId: string): Promise<Artifact | null> {
    return withDb((db) =>
      db.artifact.findUnique({
        where: { id, organizationId },
      })
    );
  },

  findByIds(
    ids: readonly string[],
    organizationId: string
  ): Promise<Pick<Artifact, "id" | "type">[]> {
    const artifactIds = [...new Set(ids)];
    if (artifactIds.length === 0) {
      return Promise.resolve([]);
    }

    return withDb((db) =>
      db.artifact.findMany({
        where: {
          id: { in: artifactIds },
          organizationId,
        },
        select: {
          id: true,
          type: true,
        },
      })
    );
  },

  list(options: {
    organizationId: string;
    projectId?: string;
    type?: ArtifactType;
    assigneeId?: string;
  }): Promise<Artifact[]> {
    const { organizationId, projectId, type, assigneeId } = options;

    return withDb((db) =>
      db.artifact.findMany({
        where: {
          organizationId,
          ...(projectId ? { projectId } : {}),
          ...(type ? { type } : {}),
          ...(assigneeId ? { assigneeId } : {}),
          subtype: { not: ArtifactSubtype.Template },
        },
        orderBy: { createdAt: "desc" },
      })
    );
  },
};
