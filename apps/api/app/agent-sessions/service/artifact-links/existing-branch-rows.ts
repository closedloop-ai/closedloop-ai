import { Prisma } from "@repo/database";
import type { AgentSessionUpsertTx } from "../records";

export type ExistingBranchRow = {
  artifactId: string;
  repositoryFullName: string;
  branchName: string;
  assigned: boolean;
};

export async function readExistingBranchRows(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  identities: readonly { repositoryFullName: string; branchName: string }[]
): Promise<ExistingBranchRow[]> {
  return await tx.$queryRaw<ExistingBranchRow[]>(Prisma.sql`
    SELECT
      b.artifact_id AS "artifactId",
      b.repository_full_name AS "repositoryFullName",
      b.branch_name AS "branchName",
      a.assignee_id IS NOT NULL AS "assigned"
    FROM branch_detail b
    JOIN artifacts a ON a.id = b.artifact_id
    WHERE b.organization_id = ${organizationId}::uuid
      AND (b.repository_full_name, b.branch_name) IN (
        SELECT * FROM unnest(
          ${identities.map((identity) => identity.repositoryFullName)}::text[],
          ${identities.map((identity) => identity.branchName)}::text[]
        )
      )
  `);
}
