import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { repositoryAuthorityOracleSql } from "@/__tests__/support/stored-values/derived-branch-oracle/repository-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  observeRepository,
  REPOSITORY_AUTHORITY_ENQUEUE_MIGRATION,
  seedAuthorityWorld,
} from "@/__tests__/support/stored-values/repository-authority.test-fixtures";
import { seedRepositoryAuthorityCases } from "@/__tests__/support/stored-values/repository-authority-cases";
import { repositoryAuthorityContract } from "@/__tests__/support/stored-values/repository-authority-contract";
import { runShippedEnqueue } from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import {
  describeStoredValueContract,
  pendingMarkTargets,
} from "@/__tests__/support/stored-values/stored-value-contract";
import {
  createPublicationBranch,
  LATER_OBSERVED_AT,
  stampFirstPush,
} from "@/__tests__/support/stored-values/verified-publication.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { repositoryAuthorityStoredValue } from "@/app/branches/stored-values/repository-authority";
import { resolveStoredValueMarks } from "@/app/stored-values/drain-resolve";
import { registeredStoredValueKeys } from "@/app/stored-values/registry";
import {
  StoredValueKey,
  StoredValuePriority,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

type StoredRow = { id: string; stored: boolean };

function readStored(organizationIds: readonly string[]): Promise<StoredRow[]> {
  return withDb((db) =>
    db.$queryRaw<StoredRow[]>(Prisma.sql`
      SELECT artifact_id::text AS id, repository_authority_eligible AS stored
      FROM branch_detail
      WHERE organization_id = ANY (${[...organizationIds]}::uuid[])
      ORDER BY artifact_id
    `)
  );
}

async function readOracle(
  organizationIds: readonly string[]
): Promise<StoredRow[]> {
  const rows: StoredRow[] = [];
  for (const organizationId of organizationIds) {
    rows.push(
      ...(await withDb((db) =>
        db.$queryRaw<StoredRow[]>(Prisma.sql`
          SELECT target_id AS id, repository_authority_eligible AS stored
          FROM (${repositoryAuthorityOracleSql(organizationId)}) oracle
        `)
      ))
    );
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

describe.skipIf(!DATABASE_URL)(
  "ISS-13964 repository_authority stored value",
  () => {
    afterEach(() => organizations.cleanup());

    describeStoredValueContract(
      repositoryAuthorityContract(organizations),
      () => organizations.cleanup()
    );

    it("settles every case of the parity fixture to the oracle and to its value today", async () => {
      const { organizationIds, cases } =
        await seedRepositoryAuthorityCases(organizations);
      await drainUntilQuiescent();

      const stored = await readStored(organizationIds);
      expect(stored).toEqual(await readOracle(organizationIds));
      const byId = new Map(stored.map((row) => [row.id, row.stored]));
      expect(
        cases.map(({ name, branchId }) => [name, byId.get(branchId)])
      ).toEqual(cases.map(({ name, eligible }) => [name, eligible]));
    });

    it("a push queues its repository's Branches at fan-out priority, and no other value but for the pushed Branch", async () => {
      const world = await seedAuthorityWorld(organizations);
      const pushed = await createPublicationBranch(world, { linked: true });
      const sibling = await createPublicationBranch(world, { linked: true });
      const unlinked = await createPublicationBranch(world);
      await drainUntilQuiescent();

      await observeRepository(world, { observedAt: LATER_OBSERVED_AT });
      await stampFirstPush(pushed.id);
      await resolveStoredValueMarks({ valueKeys: registeredStoredValueKeys() });

      const queued = await withDb(
        (db) => db.$queryRaw<
          { value: string; target: string; priority: number }[]
        >`
          SELECT value_key AS value, target_key AS target, priority::int AS priority
          FROM stored_value_queue
          WHERE organization_id = ${world.organizationId}::uuid
          ORDER BY value_key, target_key
        `
      );
      const fanOut = [pushed.id, sibling.id, unlinked.id].sort().map((id) => ({
        value: StoredValueKey.RepositoryAuthority,
        target: id,
        priority: StoredValuePriority.FanOut,
      }));
      expect(
        queued.filter((row) => row.value === StoredValueKey.RepositoryAuthority)
      ).toEqual(fanOut);
      expect(
        queued.filter((row) => row.value !== StoredValueKey.RepositoryAuthority)
      ).toEqual([
        {
          value: StoredValueKey.VerifiedPublication,
          target: pushed.id,
          priority: StoredValuePriority.Fresh,
        },
      ]);
    });

    it("a repository mark alone resolves its linked Branches, and no unlinked one holding its name", async () => {
      const world = await seedAuthorityWorld(organizations);
      const linked = await createPublicationBranch(world, { linked: true });
      await createPublicationBranch(world);
      await drainUntilQuiescent();

      await withDb(
        (db) => db.$executeRaw`
          INSERT INTO stored_value_marks (value_key, subject_kind, subject_key)
          VALUES (${StoredValueKey.RepositoryAuthority}, ${StoredValueSubjectKind.Repository}, ${world.repositoryId})
        `
      );

      expect(await pendingMarkTargets(repositoryAuthorityStoredValue)).toEqual([
        linked.id,
      ]);
      await drainUntilQuiescent();
    });

    it("backfill = recompute: the shipped enqueue settles every Branch to the oracle", async () => {
      const { organizationIds } =
        await seedRepositoryAuthorityCases(organizations);
      await drainUntilQuiescent();
      const settled = await readStored(organizationIds);
      await withDb(
        (db) => db.$executeRaw`
          UPDATE branch_detail
             SET repository_authority_eligible = NOT repository_authority_eligible
           WHERE organization_id = ANY (${organizationIds}::uuid[])
        `
      );
      expect(await readStored(organizationIds)).toEqual(
        settled.map((row) => ({ ...row, stored: !row.stored }))
      );

      await runShippedEnqueue(REPOSITORY_AUTHORITY_ENQUEUE_MIGRATION);
      await drainUntilQuiescent();

      expect(await readStored(organizationIds)).toEqual(settled);
      expect(settled).toEqual(await readOracle(organizationIds));
    });
  }
);
