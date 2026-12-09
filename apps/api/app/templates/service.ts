import {
  type Document,
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import {
  documentIncludeWithUser,
  generateSlug,
  toDocument,
} from "@/app/documents/document-utils";
import { documentVersionService } from "@/app/documents/document-version-service";
import { PRD_TEMPLATE } from "@/app/documents/template-seeds";
import { getPrismaErrorCode } from "@/lib/db-utils";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

const SEED_TEMPLATE_TX_MAX_WAIT_MS = 5000;
const SEED_TEMPLATE_TX_TIMEOUT_MS = 30_000;

export const documentTemplatesService = {
  async findOrgTemplate(
    organizationId: string,
    templateForType: DocumentType
  ): Promise<Document | null> {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: {
          type: ArtifactType.DOCUMENT,
          organizationId,
          document: { templateForType },
        },
        include: documentIncludeWithUser,
      })
    );
    if (!artifact) {
      return null;
    }
    return toDocument(artifact);
  },

  async ensureDefaultTemplates(
    organizationId: string,
    userId: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<void> {
    const seeded = await withDb((db) =>
      db.documentDetail.findFirst({
        where: {
          templateForType: DocumentType.Prd,
          artifact: { organizationId, type: ArtifactType.DOCUMENT },
        },
        select: {
          artifactId: true,
          versions: { select: { id: true }, take: 1 },
        },
      })
    );
    if (seeded && seeded.versions.length > 0) {
      return;
    }

    const lockKey = `document:template-for-type:${organizationId}:${DocumentType.Prd}`;
    try {
      await withDb.tx(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint))`;

          const existing = await tx.documentDetail.findFirst({
            where: {
              templateForType: DocumentType.Prd,
              artifact: { organizationId, type: ArtifactType.DOCUMENT },
            },
            select: { artifactId: true },
          });

          let templateId: string;
          let changed = false;
          if (existing) {
            templateId = existing.artifactId;
          } else {
            const created = await tx.artifact.create({
              data: {
                type: ArtifactType.DOCUMENT,
                subtype: DocumentType.Template,
                templateForType: DocumentType.Prd,
                organizationId,
                projectId: null,
                createdById: userId,
                name: "Product Requirements Document Template",
                slug: generateSlug(),
                status: DocumentStatus.Draft,
                document: {
                  create: {
                    templateForType: DocumentType.Prd,
                    latestVersion: 1,
                    repositorySnapshot: {
                      repositories: [],
                      source: SnapshotSource.None,
                    },
                  },
                },
              },
              select: { id: true },
            });
            templateId = created.id;
            changed = true;
          }

          const existingVersion =
            await documentVersionService.getLatest(templateId);
          if (!existingVersion) {
            await documentVersionService.createVersion(
              templateId,
              organizationId,
              null,
              PRD_TEMPLATE
            );
            changed = true;
          }
          await recordWrite?.(tx, { changed });
        },
        {
          maxWait: SEED_TEMPLATE_TX_MAX_WAIT_MS,
          timeout: SEED_TEMPLATE_TX_TIMEOUT_MS,
        }
      );
    } catch (error) {
      if (getPrismaErrorCode(error) !== "P2002") {
        throw error;
      }
      await withDb.tx(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint))`;
          const winner = await tx.documentDetail.findFirst({
            where: {
              templateForType: DocumentType.Prd,
              artifact: { organizationId, type: ArtifactType.DOCUMENT },
            },
            select: { artifactId: true },
          });
          if (!winner) {
            throw error;
          }
          const existingVersion = await documentVersionService.getLatest(
            winner.artifactId
          );
          if (!existingVersion) {
            await documentVersionService.createVersion(
              winner.artifactId,
              organizationId,
              null,
              PRD_TEMPLATE
            );
          }
          await recordWrite?.(tx, { changed: !existingVersion });
        },
        {
          maxWait: SEED_TEMPLATE_TX_MAX_WAIT_MS,
          timeout: SEED_TEMPLATE_TX_TIMEOUT_MS,
        }
      );
    }
  },
};
