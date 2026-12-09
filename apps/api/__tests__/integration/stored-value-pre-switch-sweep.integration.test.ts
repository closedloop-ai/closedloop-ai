import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { lastActivityContract } from "@/__tests__/support/stored-values/last-activity-contract";
import { pullRequestAndChangesContract } from "@/__tests__/support/stored-values/pull-request-and-changes-contract";
import { STORED_VALUE_ORACLES } from "@/__tests__/support/stored-values/render-audit";
import { repositoryAuthorityContract } from "@/__tests__/support/stored-values/repository-authority-contract";
import {
  createBranches,
  createSession,
  linkWrote,
  runShippedEnqueue,
  seedWorld,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import {
  readParity,
  readStoredRows,
  type StoredValueContract,
} from "@/__tests__/support/stored-values/stored-value-contract";
import { verifiedPublicationContract } from "@/__tests__/support/stored-values/verified-publication-contract";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { sessionLinkFactsStoredValue } from "@/app/branches/stored-values/branch-session-link-facts";
import { lastActivityStoredValue } from "@/app/branches/stored-values/last-activity";
import { STORED_VALUE_PARK_ATTEMPTS } from "@/app/stored-values/drain-failure";
import {
  StoredValueKey,
  StoredValuePriority,
} from "@/app/stored-values/stored-value-types";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();
const SWEPT_VALUE_KEYS = [
  StoredValueKey.LastActivity,
  StoredValueKey.PullRequestAndChanges,
  StoredValueKey.RepositoryAuthority,
  StoredValueKey.SessionLinkFacts,
  StoredValueKey.VerifiedPublication,
];
const SWEEP_MIGRATIONS = SWEPT_VALUE_KEYS.map(
  (key, index) =>
    `202611182100${index}0_iss13964_stored_value_pre_switch_sweep_${key}`
);
const OVERWRITTEN_AT = new Date("2031-01-01T00:00:00.000Z");

const sessionLinkFactsContract: StoredValueContract = {
  value: sessionLinkFactsStoredValue,
  oracleSql: STORED_VALUE_ORACLES[sessionLinkFactsStoredValue.key],
  async seedFixture() {
    const world = await seedWorld(organizations);
    const [wrote = ""] = await createBranches(world, 2);
    await linkWrote(world, [await createSession(world)], wrote);
    return world.organizationId;
  },
  writerKinds: [],
};

type QueuedValue = {
  value: string;
  queued: number;
  reset: boolean;
  parked: boolean;
};

function readQueue(organizationIds: readonly string[]): Promise<QueuedValue[]> {
  return withDb((db) =>
    db.$queryRaw<QueuedValue[]>(Prisma.sql`
      SELECT value_key AS value, count(*)::int AS queued,
             bool_and(attempts = 0 AND parked_at IS NULL AND next_attempt_at <= now()
                      AND priority = ${StoredValuePriority.Backfill}) AS reset,
             bool_and(attempts = ${STORED_VALUE_PARK_ATTEMPTS} AND parked_at IS NOT NULL
                      AND next_attempt_at > now()) AS parked
      FROM stored_value_queue
      WHERE organization_id = ANY (${[...organizationIds]}::uuid[])
      GROUP BY value_key
      ORDER BY value_key
    `)
  );
}

async function overwriteAndPark(
  organizationIds: readonly string[]
): Promise<void> {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE branch_detail SET last_activity_at = ${OVERWRITTEN_AT}
      WHERE organization_id = ANY (${[...organizationIds]}::uuid[])
    `)
  );
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO stored_value_queue
        (value_key, target_key, organization_id, priority, dirty_seq, attempts, next_attempt_at, parked_at)
      SELECT swept.value_key, artifact_id::text, organization_id,
             ${StoredValuePriority.Backfill}, nextval('stored_value_dirty_seq'),
             ${STORED_VALUE_PARK_ATTEMPTS}, now() + interval '1 hour', now()
      FROM branch_detail
      CROSS JOIN unnest(${SWEPT_VALUE_KEYS}::text[]) AS swept(value_key)
      WHERE organization_id = ANY (${[...organizationIds]}::uuid[])
    `)
  );
}

describe.skipIf(!DATABASE_URL)("ISS-13964 pre-switch sweep", () => {
  afterEach(() => organizations.cleanup());

  it("re-queues every Branch for each swept value with its retry state reset, and the drain settles each to its oracle", async () => {
    const contracts = [
      sessionLinkFactsContract,
      verifiedPublicationContract(organizations),
      repositoryAuthorityContract(organizations),
      pullRequestAndChangesContract(organizations),
      lastActivityContract(organizations),
    ];
    const organizationIds: string[] = [];
    for (const contract of contracts) {
      organizationIds.push(await contract.seedFixture());
    }
    await drainUntilQuiescent();
    await overwriteAndPark(organizationIds);
    await drainUntilQuiescent();
    const overwritten = await readStoredRows(
      organizationIds,
      lastActivityStoredValue
    );
    expect(overwritten.size).toBeGreaterThan(contracts.length);
    expect([...overwritten.values()]).toEqual(
      [...overwritten.values()].map(() => [OVERWRITTEN_AT])
    );
    expect(await readQueue(organizationIds)).toEqual(
      SWEPT_VALUE_KEYS.map((value) => ({
        value,
        queued: overwritten.size,
        reset: false,
        parked: true,
      }))
    );

    for (const migration of SWEEP_MIGRATIONS) {
      await runShippedEnqueue(migration);
    }

    expect(await readQueue(organizationIds)).toEqual(
      SWEPT_VALUE_KEYS.map((value) => ({
        value,
        queued: overwritten.size,
        reset: true,
        parked: false,
      }))
    );

    await drainUntilQuiescent();

    expect(await readQueue(organizationIds)).toEqual([]);
    for (const contract of contracts) {
      for (const organizationId of organizationIds) {
        const { stored, oracle } = await readParity(contract, organizationId);
        expect(stored, contract.value.key).toEqual(oracle);
      }
    }
    const settled = await readStoredRows(
      organizationIds,
      lastActivityStoredValue
    );
    expect(
      [...settled.values()].filter(
        ([instant]) =>
          instant instanceof Date &&
          instant.getTime() === OVERWRITTEN_AT.getTime()
      )
    ).toEqual([]);
  });
});
