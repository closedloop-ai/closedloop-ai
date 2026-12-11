import { withDb } from "@repo/database";
import { allocationInvalidationStorage } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import { deriveImplementationEvidence } from "@/app/agent-sessions/service/attribution/derive-implementation-evidence";
import {
  AllocationProjectionSkip,
  persistSessionAllocationProjection,
} from "@/app/agent-sessions/service/attribution/session-allocation-projection";
import type { VibeSeedContext } from "../stage";

export async function seedSessionAllocations(
  context: VibeSeedContext
): Promise<void> {
  const sessions = await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        artifact: { organizationId: context.organizationId },
        tokenEvents: { some: {} },
      },
      select: { artifactId: true },
      orderBy: { artifactId: "asc" },
    })
  );
  const sessionIds = sessions.map((session) => session.artifactId);
  await allocationInvalidationStorage().run(new Map(), () =>
    withDb.tx((tx) =>
      deriveImplementationEvidence(tx, {
        organizationId: context.organizationId,
        sessionIds,
      })
    )
  );

  let allocations = 0;
  let shares = 0;
  const skipped: Record<AllocationProjectionSkip, number> = {
    [AllocationProjectionSkip.NotReconciled]: 0,
    [AllocationProjectionSkip.Superseded]: 0,
    [AllocationProjectionSkip.ImplementationPending]: 0,
    [AllocationProjectionSkip.Failed]: 0,
  };
  for (const agentSessionId of sessionIds) {
    const outcome = await persistSessionAllocationProjection({
      organizationId: context.organizationId,
      agentSessionId,
      implementationPending: false,
    });
    if (outcome.stored) {
      allocations += 1;
      shares += outcome.shareRows;
    } else {
      skipped[outcome.skip] += 1;
    }
  }
  context.log(
    `allocation projection: ${allocations} session(s), ${shares} share(s); skipped ${Object.entries(
      skipped
    )
      .map(([reason, count]) => `${reason}=${count}`)
      .join(", ")}`
  );
  if (
    skipped[AllocationProjectionSkip.Failed] > 0 ||
    skipped[AllocationProjectionSkip.NotReconciled] > 0
  ) {
    throw new Error(
      `seeded allocation projection failed for ${skipped[AllocationProjectionSkip.Failed]} session(s) and could not reconcile ${skipped[AllocationProjectionSkip.NotReconciled]} session(s)`
    );
  }
  if (allocations === 0 || shares === 0) {
    throw new Error(
      `seeded allocation projection produced ${allocations} session(s) and ${shares} share(s)`
    );
  }
}
