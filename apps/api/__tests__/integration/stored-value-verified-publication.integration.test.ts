import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { verifiedPublicationOracleSql } from "@/__tests__/support/stored-values/derived-branch-oracle/verified-publication";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { runShippedEnqueue } from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import { describeStoredValueContract } from "@/__tests__/support/stored-values/stored-value-contract";
import {
  createPublicationBranch,
  createPublishedBranch,
  seedPublicationWorld,
  VERIFIED_PUBLICATION_ENQUEUE_MIGRATION,
} from "@/__tests__/support/stored-values/verified-publication.test-fixtures";
import { verifiedPublicationContract } from "@/__tests__/support/stored-values/verified-publication-contract";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!DATABASE_URL)(
  "ISS-13964 verified_publication stored value",
  () => {
    afterEach(() => organizations.cleanup());

    describeStoredValueContract(
      verifiedPublicationContract(organizations),
      () => organizations.cleanup()
    );

    it("backfill = recompute: the shipped enqueue settles every Branch to the oracle", async () => {
      const world = await seedPublicationWorld(organizations);
      const published = await createPublishedBranch(world, { linked: true });
      const unpublished = await createPublicationBranch(world);
      await drainUntilQuiescent();
      await withDb(
        (db) => db.$executeRaw`
          UPDATE branch_detail
             SET verified_publication = (artifact_id = ${unpublished.id}::uuid)
           WHERE organization_id = ${world.organizationId}::uuid
        `
      );
      const read = () =>
        withDb(
          (db) => db.$queryRaw<{ id: string; stored: boolean }[]>`
            SELECT artifact_id::text AS id, verified_publication AS stored
            FROM branch_detail
            WHERE organization_id = ${world.organizationId}::uuid
            ORDER BY artifact_id
          `
        );
      const rows = (expected: Record<string, boolean>) =>
        Object.keys(expected)
          .sort()
          .map((id) => ({ id, stored: expected[id] }));
      expect(await read()).toEqual(
        rows({ [published.id]: false, [unpublished.id]: true })
      );

      await runShippedEnqueue(VERIFIED_PUBLICATION_ENQUEUE_MIGRATION);
      await drainUntilQuiescent();

      const stored = await read();
      const oracle = await withDb((db) =>
        db.$queryRaw<{ id: string; stored: boolean }[]>(Prisma.sql`
          SELECT target_id AS id, verified_publication AS stored
          FROM (${verifiedPublicationOracleSql(world.organizationId)}) oracle
          ORDER BY target_id::uuid
        `)
      );
      expect(stored).toEqual(oracle);
      expect(stored).toEqual(
        rows({ [published.id]: true, [unpublished.id]: false })
      );
    });
  }
);
