/**
 * @file iss14597-rederive-capped-operation-claims-migration.test.ts
 * @description ISS-14597: desktop migration
 * `20261202172513_iss14597_rederive_capped_operation_claims` parks for the boot
 * rebuild exactly the sessions whose stored coverage counts a dropped claim, so
 * claims the 100-page ceiling dropped are extracted again. A coverage the
 * migration cannot read parks nothing and does not fail the migration.
 */
import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import {
  createOperationClaimsMigrationFixture,
  SEEDED_REVISION,
  seedOperationClaimsCoverage,
  sessionRevisions,
} from "./helpers/operation-claims-migration-fixture.js";

const fixture = createOperationClaimsMigrationFixture(
  "20261202172513_iss14597_rederive_capped_operation_claims"
);

afterAll(fixture.cleanup);

test("parks only the sessions whose stored coverage counts a dropped claim", async () => {
  const db = await fixture.openPredecessorDatabase();
  try {
    await seedOperationClaimsCoverage(db, {
      capped: '{"claimsDroppedByCap":13}',
      complete: '{"claimsDroppedByCap":0}',
      "no-count": '{"harness":"claude"}',
      "text-count": '{"claimsDroppedByCap":"12"}',
      malformed: "{not json",
    });

    await db.exec(fixture.migrationSql());

    assert.deepEqual(await sessionRevisions(db), [
      { data_revision: 0, id: "capped" },
      { data_revision: SEEDED_REVISION, id: "complete" },
      { data_revision: SEEDED_REVISION, id: "malformed" },
      { data_revision: SEEDED_REVISION, id: "no-claims" },
      { data_revision: SEEDED_REVISION, id: "no-count" },
      { data_revision: SEEDED_REVISION, id: "text-count" },
    ]);
  } finally {
    await db.close();
  }
});
