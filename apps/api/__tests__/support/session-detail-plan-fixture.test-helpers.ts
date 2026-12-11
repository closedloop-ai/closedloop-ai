import { withDb } from "@repo/database";
import {
  analyzeTables,
  purgeFixtureOrganizations,
} from "@repo/database/__tests__/test-helpers/planner-fixture";
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";

export type SessionDetailPlanFixture = {
  clerkPrefix: string;
  orgIds: readonly string[];
  description: string;
};

type RawExecutor = {
  $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number>;
};

export type InsertSessionRows = (
  db: RawExecutor,
  orgIds: string[]
) => Promise<void>;

const FIXTURE_ORG_SELECTOR =
  "SELECT id FROM organizations WHERE clerk_id LIKE $1 || '%'";

const SEEDED_TABLES = ["artifacts", "session_detail"] as const;

export async function seedSessionDetailPlanFixture(
  fixture: SessionDetailPlanFixture,
  insertSessionRows: InsertSessionRows
): Promise<void> {
  const orgs = [...fixture.orgIds];
  await withDb(async (db) => {
    await db.$executeRawUnsafe(
      `INSERT INTO "organizations" (id, clerk_id, name, slug, updated_at)
       SELECT org_id, $2 || org_id, $2 || org_id, replace($2, '_', '-') || org_id, NOW()
         FROM unnest($1::uuid[]) AS org_id`,
      orgs,
      fixture.clerkPrefix
    );
    await db.$executeRawUnsafe(
      `INSERT INTO "users" (id, clerk_id, organization_id, email, updated_at)
       SELECT gen_random_uuid(), 'user_' || $2 || org_id, org_id,
              replace($2, '_', '-') || org_id || '@example.test', NOW()
         FROM unnest($1::uuid[]) AS org_id`,
      orgs,
      fixture.clerkPrefix
    );
    await db.$executeRawUnsafe(
      `INSERT INTO "compute_targets" (id, organization_id, user_id, machine_name, platform, updated_at)
       SELECT gen_random_uuid(), u.organization_id, u.id, $2, 'darwin', NOW()
         FROM "users" AS u
        WHERE u.organization_id = ANY($1::uuid[])`,
      orgs,
      fixture.clerkPrefix
    );
    await insertSessionRows(db, orgs);
  });
  await withFixtureRawClient(`the ${fixture.description} ANALYZE`, (c) =>
    analyzeTables(c, SEEDED_TABLES)
  );
}

export function purgeSessionDetailPlanFixture(
  fixture: SessionDetailPlanFixture
): Promise<void> {
  const scope = `(${FIXTURE_ORG_SELECTOR})`;
  return withFixtureRawClient(`the ${fixture.description} purge`, (c) =>
    purgeFixtureOrganizations(c, {
      selector: FIXTURE_ORG_SELECTOR,
      leafDeletes: [
        `DELETE FROM session_detail WHERE organization_id IN ${scope}`,
        `DELETE FROM artifacts WHERE organization_id IN ${scope}`,
        `DELETE FROM compute_targets WHERE organization_id IN ${scope}`,
        `DELETE FROM users WHERE organization_id IN ${scope}`,
      ],
      values: [fixture.clerkPrefix],
      label: `${fixture.clerkPrefix} ${fixture.description} sweep failed`,
    })
  );
}
