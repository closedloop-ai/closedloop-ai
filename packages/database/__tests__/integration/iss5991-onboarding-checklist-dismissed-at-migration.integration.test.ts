import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

const MIGRATION_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "..",
    "prisma",
    "migrations",
    "20260817155624_iss5991_user_onboarding_checklist_dismissed_at",
    "migration.sql"
  ),
  "utf8"
);

const DATABASE_URL = process.env.DATABASE_URL;

const DISMISSED_ORG_ID = "019f5991-0000-7000-8000-000000000001";
const DISMISSED_USER_A = "019f5991-0000-7000-8000-000000000002";
const DISMISSED_USER_B = "019f5991-0000-7000-8000-000000000003";
const MALFORMED_ORG_ID = "019f5991-0000-7000-8000-000000000004";
const MALFORMED_USER = "019f5991-0000-7000-8000-000000000005";
const NON_STRING_ORG_ID = "019f5991-0000-7000-8000-000000000006";
const NON_STRING_USER = "019f5991-0000-7000-8000-000000000007";
const PREFIX_ONLY_ORG_ID = "019f5991-0000-7000-8000-000000000008";
const PREFIX_ONLY_USER = "019f5991-0000-7000-8000-000000000009";
const IMPOSSIBLE_ORG_ID = "019f5991-0000-7000-8000-00000000000c";
const IMPOSSIBLE_USER = "019f5991-0000-7000-8000-00000000000d";
const UNTOUCHED_ORG_ID = "019f5991-0000-7000-8000-00000000000a";
const UNTOUCHED_USER = "019f5991-0000-7000-8000-00000000000b";

const DISMISSED_AT_ISO = "2026-02-03T04:05:06.789Z";
const DISMISSED_AT_STORED = "2026-02-03 04:05:06.789";

describe.skipIf(!DATABASE_URL)(
  "ISS-5991 per-user onboarding dismissal backfill migration",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    beforeEach(async () => {
      await client.query("BEGIN");
      await client.query(
        'ALTER TABLE "users" DROP COLUMN "onboarding_checklist_dismissed_at"'
      );
      await seedFixture(client);
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("carries an org-wide dismissal onto every member at the instant it was recorded", async () => {
      await client.query(MIGRATION_SQL);

      expect(await readDismissedAt(client, DISMISSED_USER_A)).toBe(
        DISMISSED_AT_STORED
      );
      expect(await readDismissedAt(client, DISMISSED_USER_B)).toBe(
        DISMISSED_AT_STORED
      );
    });

    it.each([
      ["a string that is not a timestamp", MALFORMED_USER],
      ["a non-string JSON value", NON_STRING_USER],
      ["a date-only prefix with no time part", PREFIX_ONLY_USER],
      ["an ISO-shaped but calendar-impossible date", IMPOSSIBLE_USER],
      ["no onboarding state at all", UNTOUCHED_USER],
    ])(
      "skips %s rather than aborting the migration",
      async (_label, userId) => {
        await client.query(MIGRATION_SQL);

        expect(await readDismissedAt(client, userId)).toBeNull();
      }
    );

    it("leaves the legacy org-level value in place for a version-skewed reader", async () => {
      await client.query(MIGRATION_SQL);

      const { rows } = await client.query<{ dismissedAt: string | null }>(
        `SELECT "settings" -> 'onboarding' ->> 'checklistDismissedAt' AS "dismissedAt"
         FROM "organizations" WHERE "id" = $1`,
        [DISMISSED_ORG_ID]
      );
      expect(rows[0]?.dismissedAt).toBe(DISMISSED_AT_ISO);
    });
  }
);

async function readDismissedAt(
  client: Client,
  userId: string
): Promise<string | null> {
  const { rows } = await client.query<{ dismissedAt: string | null }>(
    `SELECT to_char("onboarding_checklist_dismissed_at", 'YYYY-MM-DD HH24:MI:SS.MS') AS "dismissedAt"
     FROM "users" WHERE "id" = $1`,
    [userId]
  );
  return rows[0]?.dismissedAt ?? null;
}

async function seedFixture(client: Client): Promise<void> {
  const orgs: ReadonlyArray<readonly [string, string]> = [
    [
      DISMISSED_ORG_ID,
      JSON.stringify({
        onboarding: {
          wizardCompletedAt: "2026-01-02T03:04:05.000Z",
          checklistDismissedAt: DISMISSED_AT_ISO,
        },
      }),
    ],
    [
      MALFORMED_ORG_ID,
      JSON.stringify({
        onboarding: { checklistDismissedAt: "not-a-timestamp" },
      }),
    ],
    [
      NON_STRING_ORG_ID,
      JSON.stringify({ onboarding: { checklistDismissedAt: 1_770_000_000 } }),
    ],
    [
      PREFIX_ONLY_ORG_ID,
      JSON.stringify({ onboarding: { checklistDismissedAt: "2026-02-03T" } }),
    ],
    [
      IMPOSSIBLE_ORG_ID,
      JSON.stringify({
        onboarding: { checklistDismissedAt: "2026-02-31T00:00:00.000Z" },
      }),
    ],
    [UNTOUCHED_ORG_ID, JSON.stringify({})],
  ];

  for (const [orgId, settings] of orgs) {
    await client.query(
      `INSERT INTO "organizations" ("id", "clerk_id", "name", "slug", "settings", "updated_at")
       VALUES ($1, $2, 'ISS-5991 Org', $3, $4::jsonb, now())`,
      [orgId, `org_${orgId}`, `iss5991-${orgId}`, settings]
    );
  }

  const users: ReadonlyArray<readonly [string, string]> = [
    [DISMISSED_USER_A, DISMISSED_ORG_ID],
    [DISMISSED_USER_B, DISMISSED_ORG_ID],
    [MALFORMED_USER, MALFORMED_ORG_ID],
    [NON_STRING_USER, NON_STRING_ORG_ID],
    [PREFIX_ONLY_USER, PREFIX_ONLY_ORG_ID],
    [IMPOSSIBLE_USER, IMPOSSIBLE_ORG_ID],
    [UNTOUCHED_USER, UNTOUCHED_ORG_ID],
  ];

  for (const [userId, orgId] of users) {
    await client.query(
      `INSERT INTO "users" ("id", "clerk_id", "organization_id", "email", "updated_at")
       VALUES ($1, $2, $3, $4, now())`,
      [userId, `user_${userId}`, orgId, `${userId}@iss5991.invalid`]
    );
  }
}
