import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT } from "./allocation-invalidation-sink";
import { projectCommittedAllocations } from "./project-committed-allocations";

export async function projectCommittedAllocationsAfterBatch(input: {
  organizationId: string;
  sessionIds: readonly string[];
  implementationSessionIds: readonly string[];
  batchSucceeded: boolean;
}): Promise<{ error: unknown } | null> {
  try {
    await projectCommittedAllocations(
      input.organizationId,
      input.sessionIds,
      input.implementationSessionIds
    );
    return null;
  } catch (error) {
    if (input.batchSucceeded) {
      return { error };
    }
    log.warn(SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT, {
      level: "warn",
      status: "warn",
      organizationId: input.organizationId,
      sessionCount:
        input.sessionIds.length + input.implementationSessionIds.length,
      error: parseError(error),
    });
    return null;
  }
}
