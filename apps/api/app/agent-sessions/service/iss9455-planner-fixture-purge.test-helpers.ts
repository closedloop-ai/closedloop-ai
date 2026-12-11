import {
  purgeFixtureOrganizations,
  purgeFixtureTables,
} from "@repo/database/__tests__/test-helpers/planner-fixture";
import { withFixtureRawClient } from "@/__tests__/utils/fixture-db";

export const FIXTURE_CLERK_PREFIX = "iss9455_planner_";
export const FIXTURE_ORG_LIKE = `${FIXTURE_CLERK_PREFIX}%`;

const FIXTURE_ORG_SELECTOR =
  "SELECT id FROM organizations WHERE clerk_id LIKE $1";

const SESSION_LEAF_DELETES = [
  `DELETE FROM artifact_links WHERE organization_id IN (${FIXTURE_ORG_SELECTOR})`,
  `DELETE FROM session_detail WHERE artifact_id IN (
     SELECT id FROM artifacts WHERE organization_id IN (${FIXTURE_ORG_SELECTOR})
   )`,
] as const;

export async function purgeFixture(): Promise<void> {
  await withFixtureRawClient("the ISS-9455 planner fixture purge", (client) =>
    purgeFixtureOrganizations(client, {
      selector: FIXTURE_ORG_SELECTOR,
      values: [FIXTURE_ORG_LIKE],
      label: "ISS-9455 planner fixture purge",
      leafDeletes: [
        ...SESSION_LEAF_DELETES,
        `DELETE FROM artifacts WHERE organization_id IN (${FIXTURE_ORG_SELECTOR})`,
        `DELETE FROM compute_targets WHERE organization_id IN (${FIXTURE_ORG_SELECTOR})`,
        `DELETE FROM users WHERE organization_id IN (${FIXTURE_ORG_SELECTOR})`,
      ],
    })
  );
}

export function purgeSessionLeaves(): Promise<void> {
  return withFixtureRawClient(
    "the ISS-9455 planner fixture session-leaf purge",
    (client) =>
      purgeFixtureTables(client, {
        deletes: SESSION_LEAF_DELETES,
        values: [FIXTURE_ORG_LIKE],
        label: "ISS-9455 planner fixture session-leaf purge",
      })
  );
}
