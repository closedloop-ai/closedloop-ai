import {
  ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
} from "@repo/api/src/types/notification";
import { Result } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";

export const OWNER_SUBSCRIPTION_BACKFILL_PAGE_SIZE = 500;

export async function backfillOwnerSubscriptions(
  organizationId: string
): Promise<Result<void>> {
  let cursor: string | undefined;
  while (true) {
    const page = await withDb.tx(async (tx) => {
      const ids = await tx.artifact.findMany({
        where: {
          organizationId,
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true },
        orderBy: { id: "asc" },
        take: OWNER_SUBSCRIPTION_BACKFILL_PAGE_SIZE,
      });
      if (ids.length === 0) {
        return ids;
      }
      await tx.$executeRaw(Prisma.sql`INSERT INTO artifact_subscriptions (organization_id, user_id, artifact_id, level, origin)
        SELECT a.organization_id, a.assignee_id, a.id, ${ArtifactSubscriptionLevel.Subscribed}::"ArtifactSubscriptionLevel", ${ArtifactSubscriptionOrigin.Owner}::"ArtifactSubscriptionOrigin"
        FROM artifacts a JOIN users u ON u.id = a.assignee_id AND u.organization_id = a.organization_id
        WHERE a.organization_id = ${organizationId}::uuid AND a.id IN (${Prisma.join(ids.map(({ id }) => Prisma.sql`${id}::uuid`))})
        ON CONFLICT (user_id, artifact_id) DO NOTHING`);
      return ids;
    });
    if (page.length < OWNER_SUBSCRIPTION_BACKFILL_PAGE_SIZE) {
      return Result.ok(undefined);
    }
    cursor = page.at(-1)?.id;
  }
}
