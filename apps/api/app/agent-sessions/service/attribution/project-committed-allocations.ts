import { recordSessionAllocationInvalidation } from "./allocation-invalidation-sink";

export async function projectCommittedAllocations(
  organizationId: string,
  sessionIds: readonly string[],
  implementationSessionIds: readonly string[]
): Promise<void> {
  await recordSessionAllocationInvalidation({
    organizationId,
    sessionIds: [...sessionIds, ...implementationSessionIds],
    implementationPendingSessionIds: implementationSessionIds,
  });
}
