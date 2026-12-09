import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { type ArtifactSubtype, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";

export const hasDatabase = Boolean(keys().DATABASE_URL);

export async function seedArtifact(params: {
  organizationId: string;
  status: string;
  subtype?: ArtifactSubtype;
  name?: string;
}): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: params.organizationId,
        type: ArtifactType.Document,
        subtype: (params.subtype ?? DocumentType.Feature) as ArtifactSubtype,
        name: params.name ?? "seeded artifact",
        status: params.status,
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

export async function seedBlocksEdge(params: {
  organizationId: string;
  sourceId: string;
  targetId: string;
}): Promise<string> {
  const link = await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId: params.organizationId,
        sourceId: params.sourceId,
        targetId: params.targetId,
        linkType: LinkType.Blocks,
      },
      select: { id: true },
    })
  );
  return link.id;
}

export function readStatus(id: string): Promise<string> {
  return withDb(async (db) => {
    const row = await db.artifact.findUniqueOrThrow({
      where: { id },
      select: { status: true },
    });
    return row.status;
  });
}

export async function terminalize(params: {
  organizationId: string;
  id: string;
  status: string;
}): Promise<void> {
  await withDb((db) =>
    db.artifact.update({
      where: { id: params.id, organizationId: params.organizationId },
      data: { status: params.status },
    })
  );
}

export async function seedBlockedFanOut(params: {
  organizationId: string;
  blockerId: string;
  count: number;
}): Promise<string[]> {
  const rows = Array.from({ length: params.count }, (_, index) => ({
    organizationId: params.organizationId,
    type: ArtifactType.Document,
    subtype: DocumentType.Feature as ArtifactSubtype,
    name: `fan-out dependent ${index}`,
    status: IssueStatus.Blocked,
  }));
  const seeded = await withDb((db) =>
    db.artifact.createManyAndReturn({ data: rows, select: { id: true } })
  );

  await withDb((db) =>
    db.artifactLink.createMany({
      data: seeded.map((row) => ({
        organizationId: params.organizationId,
        sourceId: params.blockerId,
        targetId: row.id,
        linkType: LinkType.Blocks,
      })),
    })
  );
  return seeded.map((row) => row.id);
}
