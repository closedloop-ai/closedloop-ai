import type { Prisma } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";

/** Reserved for the lane's own `where`, with wide headroom over its guards. */
const LANE_WHERE_BIND_PARAMETERS = 256;
const RETRACT_CHUNK_SIZE = bindParameterChunkSize(
  1,
  LANE_WHERE_BIND_PARAMETERS
);

/**
 * ISS-14597: delete the links `where` matches whose target is not in `kept`.
 * A `notIn` over every kept target binds one parameter per ref, and a session's
 * refs are no longer cut at 100, so the stale targets are found by reading the
 * lane's own links and deleted in bounded slices instead.
 */
export async function retractUnkeptLinks(
  tx: AgentSessionUpsertTx,
  where: Prisma.ArtifactLinkWhereInput,
  kept: ReadonlySet<string>
): Promise<void> {
  if (kept.size === 0) {
    await tx.artifactLink.deleteMany({ where });
    return;
  }
  const stored = await tx.artifactLink.findMany({
    where,
    select: { targetId: true },
  });
  const stale = stored
    .map((link) => link.targetId)
    .filter((targetId) => !kept.has(targetId));
  for (const chunk of chunksOf(stale, RETRACT_CHUNK_SIZE)) {
    await tx.artifactLink.deleteMany({
      where: { ...where, targetId: { in: chunk } },
    });
  }
}
