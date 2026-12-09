import { randomUUID } from "node:crypto";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  ArtifactType,
  DocSyncRequestKind,
  Prisma,
  withDb,
} from "@repo/database";
import { enqueuePublishLatestTx } from "@/app/doc-sync/internal/publish-latest-queue";

export async function createPublishTestDocument(
  owner: { organizationId: string; projectId: string; userId: string },
  contents: (string | null)[] = ["# One"]
): Promise<{ id: string; slug: string }> {
  const slug = `PRD-${randomUUID().slice(0, 8)}`;
  const { id } = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: owner.organizationId,
        projectId: owner.projectId,
        type: ArtifactType.DOCUMENT,
        subtype: "PRD",
        name: `document-${slug}`,
        slug,
        status: DocumentStatus.Draft,
        createdById: owner.userId,
      },
      select: { id: true },
    })
  );
  for (const [index, content] of contents.entries()) {
    await writeLatestVersion({
      artifactId: id,
      userId: owner.userId,
      version: index + 1,
      content,
    });
  }
  return { id, slug };
}

export async function writeLatestVersion(input: {
  artifactId: string;
  userId: string;
  version: number;
  content: string | null;
}): Promise<void> {
  await withDb(async (db) => {
    await db.documentDetail.upsert({
      where: { artifactId: input.artifactId },
      create: {
        artifactId: input.artifactId,
        latestVersion: input.version,
        repositorySnapshot: Prisma.JsonNull,
      },
      update: { latestVersion: input.version },
      select: { artifactId: true },
    });
    await db.documentVersion.create({
      data: {
        documentId: input.artifactId,
        version: input.version,
        content: input.content,
        createdById: input.userId,
      },
      select: { id: true },
    });
  });
}

export function recordPublishLatest(
  organizationId: string,
  artifactId: string
): Promise<void> {
  return withDb.tx((tx) =>
    enqueuePublishLatestTx(tx, { organizationId, artifactId })
  );
}

export function readPublishLatestRequest(artifactId: string) {
  return withDb((db) =>
    db.docSyncRequest.findUnique({ where: publishLatestKey(artifactId) })
  );
}

export function updatePublishLatestRequest(
  artifactId: string,
  data: Prisma.DocSyncRequestUpdateInput
) {
  return withDb((db) =>
    db.docSyncRequest.update({ where: publishLatestKey(artifactId), data })
  );
}

function publishLatestKey(artifactId: string) {
  return {
    kind_subjectKey: {
      kind: DocSyncRequestKind.PUBLISH_LATEST,
      subjectKey: artifactId,
    },
  };
}
