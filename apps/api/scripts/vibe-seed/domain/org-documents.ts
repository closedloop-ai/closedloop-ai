import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { documentService } from "@/app/documents/document-service";
import { loadSeedRoster } from "../core/base-seed-roster";
import { seedDocumentId } from "../core/seed-ids";
import type { VibeSeedContext } from "../stage";
import { SEED_ORG_DOCUMENTS } from "./content";

export async function seedOrgDocuments(
  context: VibeSeedContext
): Promise<void> {
  const { prisma, organizationId } = context;
  const existing = await prisma.artifact.findMany({
    where: {
      organizationId,
      type: ArtifactType.Document,
      subtype: DocumentType.Doc,
      projectId: null,
      name: { in: SEED_ORG_DOCUMENTS.map((document) => document.title) },
    },
    select: { name: true },
  });
  const present = new Set(existing.map((row) => row.name));
  const roster = await loadSeedRoster(context);
  const authors = [
    roster.engineers[0],
    roster.engineers[1],
    roster.pms[0],
    roster.admin,
  ];
  let created = 0;
  for (const [index, document] of SEED_ORG_DOCUMENTS.entries()) {
    if (present.has(document.title)) {
      continue;
    }
    const author = authors[index] ?? roster.admin;
    const result = await documentService.create(
      organizationId,
      author,
      {
        type: DocumentType.Doc,
        title: document.title,
        content: document.content,
        assigneeId: author,
      },
      undefined,
      seedDocumentId({
        organizationId,
        projectId: null,
        subtype: DocumentType.Doc,
        title: document.title,
      })
    );
    if (!result) {
      throw new Error(`creating document "${document.title}" failed`);
    }
    const createdAt = new Date(
      context.now.getTime() - (FIRST_WRITTEN_DAYS_AGO - index * 6) * DAY_MS
    );
    await prisma.artifact.update({
      where: { id: result.id },
      data: {
        createdAt,
        updatedAt: new Date(
          createdAt.getTime() + LAST_EDIT_AFTER_DAYS * DAY_MS
        ),
      },
      select: { id: true },
    });
    await prisma.documentDetail.update({
      where: { artifactId: result.id },
      data: {
        repositorySnapshot: {
          ...result.repositorySnapshot,
          createdAt: createdAt.toISOString(),
        },
      },
      select: { artifactId: true },
    });
    await prisma.documentVersion.updateMany({
      where: { documentId: result.id },
      data: { createdAt },
    });
    created += 1;
  }
  context.log(
    `org documents: ${created} created, ${present.size} already present`
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_WRITTEN_DAYS_AGO = 63;
const LAST_EDIT_AFTER_DAYS = 9;
