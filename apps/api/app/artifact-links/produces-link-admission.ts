import {
  type CreateArtifactLinkInput,
  LinkType,
} from "@repo/api/src/types/artifact";
import { ProjectArtifactPlacementErrorReason } from "@repo/api/src/types/project-artifact-placement";
import { Prisma, type TransactionClient } from "@repo/database";
import { readCanonicalHierarchyMetadata } from "@/app/artifacts/project-tree-service/canonical-parents";
import { fitsDepthLimit } from "@/app/documents/project-artifact-placement-helpers";
import { readAllKindsPlacementState } from "@/app/documents/project-artifact-placement-service-support";

const PRODUCES_ADMISSION_LOCK_NAMESPACE = 9001;

export type ProducesLinkRefusal =
  | typeof ProjectArtifactPlacementErrorReason.Cycle
  | typeof ProjectArtifactPlacementErrorReason.MaxDepth;

export async function refuseProducesLinkCycle(
  tx: TransactionClient,
  organizationId: string,
  sourceId: string,
  targetId: string
): Promise<ProducesLinkRefusal | null> {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(${PRODUCES_ADMISSION_LOCK_NAMESPACE}::int4, hashtext(${organizationId}::text))`
  );
  const [row] = await tx.$queryRaw<Array<{ closesCycle: boolean }>>(
    Prisma.sql`
      WITH RECURSIVE descendants AS (
        SELECT ${targetId}::uuid AS artifact_id
        UNION
        SELECT link.target_id
        FROM descendants
        JOIN artifact_links link ON link.source_id = descendants.artifact_id
        WHERE link.organization_id = ${organizationId}::uuid
          AND link.link_type = ${LinkType.Produces}::"LinkType"
      )
      SELECT EXISTS (
        SELECT 1 FROM descendants WHERE artifact_id = ${sourceId}::uuid
      ) AS "closesCycle"
    `
  );
  return row?.closesCycle ? ProjectArtifactPlacementErrorReason.Cycle : null;
}

export async function refuseProducesLinkDepth(
  tx: TransactionClient,
  organizationId: string,
  input: CreateArtifactLinkInput,
  endpoints: readonly { id: string; projectId: string | null }[]
): Promise<ProducesLinkRefusal | null> {
  const sourceProjectId = endpoints.find(
    (endpoint) => endpoint.id === input.sourceId
  )?.projectId;
  const targetProjectId = endpoints.find(
    (endpoint) => endpoint.id === input.targetId
  )?.projectId;
  if (!sourceProjectId || sourceProjectId !== targetProjectId) {
    return null;
  }
  const hierarchy = readCanonicalHierarchyMetadata(input.metadata);
  if (hierarchy?.suppressed === true) {
    return null;
  }
  const state = await readAllKindsPlacementState(tx, organizationId, [
    sourceProjectId,
  ]);
  const becomesCanonicalParent =
    hierarchy?.canonical === true ||
    !state.canonicalParents.has(input.targetId);
  if (
    !becomesCanonicalParent ||
    fitsDepthLimit([input.targetId], input.sourceId, state)
  ) {
    return null;
  }
  return ProjectArtifactPlacementErrorReason.MaxDepth;
}
