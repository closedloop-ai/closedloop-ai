import type { GitHubSyncRequest, Prisma } from "@repo/database";

export function claimGenerationFence(claim: GitHubSyncRequest) {
  return {
    id: claim.id,
    organizationId: claim.organizationId,
    claimGeneration: claim.claimGeneration,
  };
}

export function claimLeaseFence(claim: GitHubSyncRequest) {
  return { ...claimGenerationFence(claim), claimedAt: claim.claimedAt };
}

export type ClaimFence = typeof claimGenerationFence | typeof claimLeaseFence;

export async function holdClaim(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  fence: ClaimFence
) {
  const held = await db.gitHubSyncRequest.updateMany({
    where: fence(claim),
    data: { claimedAt: claim.claimedAt },
  });
  return held.count > 0;
}

export async function checkpointClaim(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  fence: ClaimFence,
  payload: unknown,
  keepClaim = false
) {
  const result = await db.gitHubSyncRequest.updateMany({
    where: fence(claim),
    data: {
      payload: JSON.parse(JSON.stringify(payload)),
      ...(keepClaim ? {} : { claimedAt: null, nextAttemptAt: new Date() }),
    },
  });
  return result.count > 0;
}
