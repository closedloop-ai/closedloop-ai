import { IssueStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { assignedArtifactTreeService } from "@/app/artifacts/assigned-artifact-tree-service";
import { generateSlug } from "@/app/documents/document-utils";

const env = keys();
export const hasDatabase = !!env.DATABASE_URL;

export const PAGE_SIZE = 10;

export type SeededArtifact = { id: string; projectId: string | null };

export async function seedArtifact(input: {
  organizationId: string;
  assigneeId: string | null;
  createdById: string;
  projectId: string | null;
  name: string;
  createdAt?: Date;
  sortOrder?: number;
  type?: ArtifactType;
}): Promise<SeededArtifact> {
  const row = await withDb((db) =>
    db.artifact.create({
      data: {
        name: input.name,
        slug: generateSlug(),
        type: input.type ?? ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.ISSUE,
        status: IssueStatus.Todo,
        organizationId: input.organizationId,
        createdById: input.createdById,
        assigneeId: input.assigneeId,
        projectId: input.projectId,
        ...(input.createdAt === undefined
          ? {}
          : { createdAt: input.createdAt }),
        ...(input.sortOrder === undefined
          ? {}
          : { sortOrder: input.sortOrder }),
      },
      select: { id: true, projectId: true },
    })
  );
  return { id: row.id, projectId: row.projectId };
}

export async function link(
  organizationId: string,
  parentId: string,
  childId: string,
  sortOrder?: number
): Promise<void> {
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: parentId,
        targetId: childId,
        linkType: "PRODUCES",
        ...(sortOrder === undefined ? {} : { sortOrder }),
      },
      select: { id: true },
    })
  );
}

export async function shippedRootIds(
  assigneeId: string,
  organizationId: string,
  viewerUserId: string
): Promise<string[]> {
  const tree =
    await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
      assigneeId,
      organizationId,
      viewerUserId
    );
  return tree.nodes.map((node) => node.root.id);
}
