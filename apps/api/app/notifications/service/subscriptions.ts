import {
  type ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
} from "@repo/api/src/types/notification";
import { Result, Status } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient } from "@repo/database";

export type SubscriptionInput = {
  organizationId: string;
  userId: string;
  artifactId: string;
  level: ArtifactSubscriptionLevel;
};

export async function setArtifactSubscription(
  tx: TransactionClient,
  input: SubscriptionInput,
  origin: ArtifactSubscriptionOrigin = ArtifactSubscriptionOrigin.Manual
): Promise<Result<void>> {
  const [artifact, user] = await Promise.all([
    tx.artifact.findFirst({
      where: { id: input.artifactId, organizationId: input.organizationId },
      select: { id: true },
    }),
    tx.user.findFirst({
      where: { id: input.userId, organizationId: input.organizationId },
      select: { id: true },
    }),
  ]);
  if (!(artifact && user)) {
    return Result.err(Status.NotFound);
  }
  await tx.$executeRaw(Prisma.sql`INSERT INTO artifact_subscriptions (organization_id, user_id, artifact_id, level, origin)
    VALUES (${input.organizationId}::uuid, ${input.userId}::uuid, ${input.artifactId}::uuid,
      ${input.level}::"ArtifactSubscriptionLevel", ${origin}::"ArtifactSubscriptionOrigin")
    ON CONFLICT (user_id, artifact_id) DO UPDATE SET level = EXCLUDED.level
    WHERE artifact_subscriptions.organization_id = EXCLUDED.organization_id
      AND EXCLUDED.origin = ${ArtifactSubscriptionOrigin.Manual}::"ArtifactSubscriptionOrigin"`);
  return Result.ok(undefined);
}

export async function removeThreadSubscription(
  tx: TransactionClient,
  input: { organizationId: string; userId: string; threadId: string }
): Promise<Result<void>> {
  const [thread, user] = await Promise.all([
    tx.commentThread.findFirst({
      where: { id: input.threadId, organizationId: input.organizationId },
      select: { id: true },
    }),
    tx.user.findFirst({
      where: { id: input.userId, organizationId: input.organizationId },
      select: { id: true },
    }),
  ]);
  if (!(thread && user)) {
    return Result.err(Status.NotFound);
  }
  await tx.threadSubscription.deleteMany({ where: input });
  return Result.ok(undefined);
}
