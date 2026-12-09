import { type Prisma, withDb } from "@repo/database";

export function createLegacyProducesLinks(
  data: Prisma.ArtifactLinkCreateManyInput[]
) {
  return withDb.tx(async (tx) => {
    await tx.$executeRaw`ALTER TABLE artifact_links DISABLE TRIGGER artifact_links_reject_produces_cycle`;
    await tx.artifactLink.createMany({ data });
    await tx.$executeRaw`ALTER TABLE artifact_links ENABLE TRIGGER artifact_links_reject_produces_cycle`;
  });
}
