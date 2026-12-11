import type { TransactionClient } from "../../generated/internal/prismaNamespace";
import type { CoreSeedResult } from "./core";
import {
  createUpsertCounts,
  deterministicUuid,
  logUpsertSummary,
  seedLog,
  upsertRow,
} from "./helpers";
import type { SeedContext } from "./index";
import { resolveSeedRunPlan, type SeedRunPlan } from "./profiles";

export async function seedExtendedEntities(
  prisma: TransactionClient,
  context: SeedContext,
  coreResult: CoreSeedResult,
  _plan: SeedRunPlan = resolveSeedRunPlan()
): Promise<void> {
  const { organizationId, userId } = context;
  const { artifactIds } = coreResult;
  const counts = createUpsertCounts();

  seedLog("Seeding extended entities (ratings, attachments)…");

  const ratingDefinitions = [
    { score: 5, comment: "Clear and complete." as string | null },
    { score: 4, comment: null },
    { score: 3, comment: "Could use more detail in the API section." },
  ];

  for (let i = 0; i < ratingDefinitions.length && i < artifactIds.length; i++) {
    const artifactId = artifactIds[i];
    const def = ratingDefinitions[i];
    const ratingId = deterministicUuid(
      `artifact-rating:${artifactId}:${userId}`
    );
    await upsertRow({
      model: "ArtifactRating",
      id: ratingId,
      upsert: () =>
        prisma.artifactRating.upsert({
          where: { id: ratingId },
          create: {
            id: ratingId,
            artifactId,
            userId,
            organizationId,
            score: def.score,
            comment: def.comment,
            artifactVersion: 1,
          },
          update: {
            score: def.score,
            comment: def.comment,
          },
          select: { id: true },
        }),
      counts,
    });
  }

  for (let i = 0; i < Math.min(2, artifactIds.length); i++) {
    const artifactId = artifactIds[i];
    const attachmentId = deterministicUuid(`file-attachment:${artifactId}:1`);
    await upsertRow({
      model: "FileAttachment",
      id: attachmentId,
      upsert: () =>
        prisma.fileAttachment.upsert({
          where: { id: attachmentId },
          create: {
            id: attachmentId,
            artifactId,
            bucket: "seed-placeholder-bucket",
            key: `seed/${organizationId}/${attachmentId}.txt`,
            filename: "design-notes.txt",
            mimeType: "text/plain",
            sizeBytes: 1024,
            createdById: userId,
          },
          update: {
            filename: "design-notes.txt",
          },
          select: { id: true },
        }),
      counts,
    });
  }

  logUpsertSummary(counts);
}
