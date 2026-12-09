import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import { readRoundTripCost } from "./round-trip-cost";

const organizationId = "0199a1b2-0000-7000-8000-000000000001";
const otherOrganizationId = "0199a1b2-0000-7000-8000-000000000002";
const firstUserId = "0199a1b2-0000-7000-8000-000000000003";
const secondUserId = "0199a1b2-0000-7000-8000-000000000004";
const missingUserId = "0199a1b2-0000-7000-8000-000000000005";
const from = new Date("2026-09-01T00:00:00.000Z");
const to = new Date("2026-09-02T00:00:00.000Z");

describe.skipIf(!process.env.DATABASE_URL)(
  "Session Mesh round-trip aggregation",
  () => {
    it("preserves org, creator, event-time boundaries and partial pricing through the production reader", async () => {
      await withDb.tx(async (db) => {
        await createFixture();

        const organization = await readRoundTripCost(organizationId, from, to);
        const firstUser = await readRoundTripCost(
          organizationId,
          from,
          to,
          firstUserId
        );
        const secondUser = await readRoundTripCost(
          organizationId,
          from,
          to,
          secondUserId
        );
        const missingUser = await readRoundTripCost(
          organizationId,
          from,
          to,
          missingUserId
        );
        const otherOrganization = await readRoundTripCost(
          otherOrganizationId,
          from,
          to
        );

        expect(organization).toEqual({
          roundTrips: 4,
          pricedRoundTrips: 3,
          costPerRoundTripUsd: 13 / 3,
        });
        expect(firstUser).toEqual({
          roundTrips: 3,
          pricedRoundTrips: 2,
          costPerRoundTripUsd: 2,
        });
        expect(secondUser).toEqual({
          roundTrips: 1,
          pricedRoundTrips: 1,
          costPerRoundTripUsd: 9,
        });
        expect(missingUser).toEqual({
          roundTrips: 0,
          pricedRoundTrips: 0,
          costPerRoundTripUsd: null,
        });
        expect(otherOrganization).toEqual({
          roundTrips: 1,
          pricedRoundTrips: 1,
          costPerRoundTripUsd: 1000,
        });

        await db.$executeRaw`
          UPDATE agent_session_token_events
          SET estimated_cost = NULL
          WHERE agent_session_id = '0199a1b2-0000-7000-8000-000000000011'::uuid
        `;
        const unpriced = await readRoundTripCost(
          organizationId,
          from,
          to,
          firstUserId
        );
        expect(unpriced).toEqual({
          roundTrips: 3,
          pricedRoundTrips: 0,
          costPerRoundTripUsd: null,
        });
      });
    });

    it("keeps a measured zero cost distinct from absent pricing", async () => {
      await withDb.tx(async (db) => {
        await createFixture();
        await db.$executeRaw`
          UPDATE agent_session_token_events SET estimated_cost = 0
        `;

        const result = await readRoundTripCost(organizationId, from, to);

        expect(result).toEqual({
          roundTrips: 4,
          pricedRoundTrips: 4,
          costPerRoundTripUsd: 0,
        });
      });
    });
  }
);

async function createFixture() {
  await withDb(async (db) => {
    await db.$executeRaw`
      CREATE TEMP TABLE artifacts (
        id uuid PRIMARY KEY,
        organization_id uuid NOT NULL,
        created_by_id uuid,
        assignee_id uuid
      ) ON COMMIT DROP
    `;
    await db.$executeRaw`
      CREATE TEMP TABLE session_detail (
        artifact_id uuid PRIMARY KEY,
        session_started_at timestamp,
        last_activity_at timestamp
      ) ON COMMIT DROP
    `;
    await db.$executeRaw`
      CREATE TEMP TABLE agent_session_token_events (
        agent_session_id uuid NOT NULL,
        event_created_at timestamp NOT NULL,
        estimated_cost numeric(14, 6)
      ) ON COMMIT DROP
    `;
    await db.$executeRaw`
      CREATE INDEX ON agent_session_token_events
        (agent_session_id, event_created_at)
    `;
    await db.$executeRaw`
      INSERT INTO artifacts VALUES
        ('0199a1b2-0000-7000-8000-000000000011', ${organizationId}::uuid, ${firstUserId}::uuid, ${secondUserId}::uuid),
        ('0199a1b2-0000-7000-8000-000000000012', ${organizationId}::uuid, ${secondUserId}::uuid, ${firstUserId}::uuid),
        ('0199a1b2-0000-7000-8000-000000000013', ${otherOrganizationId}::uuid, ${firstUserId}::uuid, ${secondUserId}::uuid),
        ('0199a1b2-0000-7000-8000-000000000014', ${organizationId}::uuid, ${firstUserId}::uuid, ${secondUserId}::uuid)
    `;
    await db.$executeRaw`
      INSERT INTO session_detail
      SELECT id, '2026-01-01'::timestamp, '2026-01-02'::timestamp
      FROM artifacts
    `;
    await db.$executeRaw`
      INSERT INTO agent_session_token_events VALUES
        ('0199a1b2-0000-7000-8000-000000000011', '2026-08-31T23:59:59.999', 100),
        ('0199a1b2-0000-7000-8000-000000000011', ${from}, 1),
        ('0199a1b2-0000-7000-8000-000000000011', '2026-09-01T12:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000011', ${to}, 3),
        ('0199a1b2-0000-7000-8000-000000000011', '2026-09-02T00:00:00.001', 200),
        ('0199a1b2-0000-7000-8000-000000000012', '2026-09-01T12:00:00', 9),
        ('0199a1b2-0000-7000-8000-000000000013', '2026-09-01T12:00:00', 1000)
    `;
  });
}
