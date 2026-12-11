import { ArtifactType } from "@repo/api/src/types/artifact";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { chunksOf } from "@/lib/chunks-of";
import { dispatchInferredOwnershipNotifications } from "@/lib/ownership-notifications";
import {
  branchOwnerSeedCandidateSql,
  branchOwnerSeedOwnerLateralSql,
} from "./branch-owner-seed-sql";

export async function seedBranchOwners(
  tx: TransactionClient,
  organizationId: string,
  branchIds: readonly string[],
  collectAssigned?: CollectBranchOwnerAssignments
): Promise<number> {
  const ids = [...new Set(branchIds)];
  let stamped = 0;
  for (const chunk of chunksOf(ids, BRANCH_OWNER_SEED_CHUNK_SIZE)) {
    const statement = Prisma.sql`
      WITH locked AS MATERIALIZED (
        SELECT l.id, l.organization_id
        FROM artifacts l
        WHERE l.organization_id = ${organizationId}::uuid
          AND l.id = ANY(${chunk}::uuid[])
          AND l.type = ${ArtifactType.Branch}::"ArtifactType"
          AND l.assignee_id IS NULL
        FOR NO KEY UPDATE SKIP LOCKED
      ),
      seed AS MATERIALIZED (
        SELECT jsonb_object_agg(a.id, branch_owner.user_id) AS owners
        FROM locked a
        ${branchOwnerSeedOwnerLateralSql()}
      )
      UPDATE artifacts t
      SET assignee_id = ((SELECT owners FROM seed) ->> t.id::text)::uuid
      WHERE t.organization_id = ${organizationId}::uuid
        AND t.id = ANY(${chunk}::uuid[])
        AND t.type = ${ArtifactType.Branch}::"ArtifactType"
        AND t.assignee_id IS NULL
        AND ((SELECT owners FROM seed) ->> t.id::text) IS NOT NULL
    `;
    if (collectAssigned) {
      const assigned = await tx.$queryRaw<BranchOwnerAssignment[]>(
        Prisma.sql`${statement} RETURNING t.id AS "artifactId", t.assignee_id AS "assigneeId"`
      );
      collectAssigned(assigned);
      stamped += assigned.length;
    } else {
      stamped += await tx.$executeRaw(statement);
    }
  }
  return stamped;
}

export async function seedBranchOwnersForLogin(
  organizationId: string,
  login: string
): Promise<number> {
  if (login === "") {
    return 0;
  }
  let stamped = 0;
  let pagesCommitted = 0;
  let after: string | null = null;
  let pageSize: number;
  do {
    const cursor: string | null = after;
    const assigned: BranchOwnerAssignment[] = [];
    let page: { ids: string[]; stamped: number };
    try {
      page = await withDb.tx(async (tx) => {
        const ids = await readLoginSeedCandidatePage(
          tx,
          organizationId,
          login,
          cursor
        );
        return {
          ids,
          stamped: await seedBranchOwners(tx, organizationId, ids, (rows) =>
            assigned.push(...rows)
          ),
        };
      });
    } catch (error) {
      throw new BranchOwnerLoginSeedError(error, { pagesCommitted, stamped });
    }
    dispatchInferredOwnershipNotifications(organizationId, assigned);
    pagesCommitted += 1;
    stamped += page.stamped;
    pageSize = page.ids.length;
    after = page.ids.at(-1) ?? after;
  } while (pageSize === BRANCH_OWNER_SEED_CHUNK_SIZE);
  return stamped;
}

async function readLoginSeedCandidatePage(
  tx: TransactionClient,
  organizationId: string,
  login: string,
  after: string | null
): Promise<string[]> {
  const afterSql =
    after === null ? Prisma.empty : Prisma.sql`AND a.id > ${after}::uuid`;
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT seed.id
    FROM (${branchOwnerSeedCandidateSql(Prisma.sql`
      a.organization_id = ${organizationId}::uuid
      ${afterSql}
      AND (
        EXISTS (
          SELECT 1 FROM commit_detail c
          WHERE c.branch_artifact_id = a.id AND c.author_login = ${login}
        )
        OR EXISTS (
          SELECT 1 FROM pull_request_detail pr
          WHERE pr.organization_id = a.organization_id
            AND pr.branch_artifact_id = a.id
            AND pr.author_login = ${login}
        )
      )
    `)}) seed
    WHERE seed.user_id = ANY(ARRAY(
      SELECT gc.user_id FROM github_user_connections gc
      WHERE gc.organization_id = ${organizationId}::uuid
        AND gc.login = ${login}
    ))
    ORDER BY seed.id
    LIMIT ${BRANCH_OWNER_SEED_CHUNK_SIZE}
  `);
  return rows.map((row) => row.id);
}

const BRANCH_OWNER_SEED_CHUNK_SIZE = 500;

export class BranchOwnerLoginSeedError extends Error {
  readonly pagesCommitted: number;
  readonly stamped: number;

  constructor(
    cause: unknown,
    progress: { pagesCommitted: number; stamped: number }
  ) {
    super(parseError(cause), { cause });
    this.name = "BranchOwnerLoginSeedError";
    this.pagesCommitted = progress.pagesCommitted;
    this.stamped = progress.stamped;
  }
}

export type BranchOwnerAssignment = { artifactId: string; assigneeId: string };
export type CollectBranchOwnerAssignments = (
  rows: readonly BranchOwnerAssignment[]
) => void;
