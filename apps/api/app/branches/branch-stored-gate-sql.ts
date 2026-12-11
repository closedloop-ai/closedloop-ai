import { ArtifactType, Prisma } from "@repo/database";

type BranchStoredGateClient = {
  $queryRaw: <T>(query: Prisma.Sql) => Promise<T>;
};

export function cloudBranchProductEligibilitySql(): Prisma.Sql {
  return Prisma.sql`(b.has_wrote_session AND b.verified_publication AND b.repository_authority_eligible)`;
}

export function cloudBranchProductEligibilitySetSql(): Prisma.Sql {
  return cloudBranchProductEligibilitySql();
}

export function cloudBranchMetricDenominatorEligibilitySetSql(): Prisma.Sql {
  return cloudBranchProductEligibilitySetSql();
}

export async function branchHasCloudEligibility(
  db: BranchStoredGateClient,
  organizationId: string,
  branchId: string
): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id
    FROM artifacts a
    INNER JOIN branch_detail b ON b.artifact_id = a.id
    WHERE a.id = ${branchId}::uuid
      AND a.organization_id = ${organizationId}::uuid
      AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
      AND ${cloudBranchProductEligibilitySql()}
    LIMIT 1
  `);
  return rows.length > 0;
}
