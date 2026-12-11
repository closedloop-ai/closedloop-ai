import type { Prisma } from "@repo/database";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import {
  meshDbState,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { readSessionMeshInsights } from "./insights";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const organizationId = "0199a1b2-0000-7000-8000-000000000001";
const otherOrganizationId = "0199a1b2-0000-7000-8000-000000000002";
const firstUserId = "0199a1b2-0000-7000-8000-000000000003";
const secondUserId = "0199a1b2-0000-7000-8000-000000000004";
const from = new Date("2026-11-23T00:00:00.000Z");
const to = new Date("2026-11-30T15:00:00.000Z");
const now = new Date("2026-11-30T16:00:00.000Z");
let client: Client;

describe.skipIf(!process.env.DATABASE_URL)(
  "Session Mesh production reporting SQL",
  () => {
    beforeAll(async () => {
      client = new Client({ connectionString: process.env.DATABASE_URL });
      await client.connect();
      // One transaction, rolled back in afterAll. Messages go into the real
      // migrated table so the plan guard below reads its real indexes; the
      // parent rows are seeded before the temp tables shadow `session_detail`,
      // which the `users` insert trigger writes to.
      await client.query("BEGIN");
      await client.query(
        `
      INSERT INTO organizations (id, clerk_id, name, slug, updated_at) VALUES
        ($1, 'org_insights_query_1', 'Insights query 1', 'insights-query-1', now()),
        ($2, 'org_insights_query_2', 'Insights query 2', 'insights-query-2', now());
    `,
        [organizationId, otherOrganizationId]
      );
      await client.query(
        `
      INSERT INTO users (id, clerk_id, organization_id, email, updated_at) VALUES
        ($2, 'user_insights_query_1', $1, 'insights-query-1@example.com', now()),
        ($3, 'user_insights_query_2', $1, 'insights-query-2@example.com', now());
    `,
        [organizationId, firstUserId, secondUserId]
      );
      await client.query(`
      CREATE TEMP TABLE session_mesh_presences (
        organization_id uuid, user_id uuid, capabilities jsonb, expires_at timestamp
      );
      CREATE TEMP TABLE session_mesh_deliveries (
        id uuid PRIMARY KEY, organization_id uuid, message_id uuid,
        recipient_user_id uuid, recipient_agent_id text, relevance jsonb,
        attempted_at timestamp, queued_at timestamp, delivered_at timestamp,
        acknowledged_at timestamp, held_at timestamp, refused_at timestamp, dismissed_at timestamp
      );
      CREATE TEMP TABLE session_mesh_metric_events (
        organization_id uuid, user_id uuid, message_id uuid,
        event_type text, metadata jsonb, created_at timestamp
      );
      CREATE TEMP TABLE artifacts (id uuid PRIMARY KEY, organization_id uuid, created_by_id uuid, assignee_id uuid);
      CREATE TEMP TABLE session_detail (artifact_id uuid PRIMARY KEY);
      CREATE TEMP TABLE agent_session_token_events (
        agent_session_id uuid, event_created_at timestamp, estimated_cost numeric(14, 6)
      );
    `);
    });

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      const db = resetMeshDb();
      db.$queryRaw.mockImplementation(
        async (query: Prisma.Sql) =>
          (
            await client.query<Record<string, unknown>>(
              query.text,
              query.values.map((value) =>
                value instanceof Date ? value.toISOString() : value
              )
            )
          ).rows
      );
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    afterAll(async () => {
      await client?.query("ROLLBACK");
      await client?.end();
    });

    it("keeps first replies and late ratings correct while excluding unrelated users, tenants and overhead from judgments", async () => {
      await client.query(
        `
      INSERT INTO session_mesh_messages (
        id, organization_id, author_user_id, kind, created_at, reply_to_message_id,
        idempotency_key, repository, revision, summary, expires_at
      )
      SELECT fixture.id::uuid, fixture.organization_id::uuid, fixture.author_user_id::uuid,
        fixture.kind, fixture.created_at::timestamp, fixture.reply_to_message_id::uuid,
        fixture.id, 'example/shared', 'sha', 'fixture', '2027-01-01'::timestamp
      FROM (VALUES
        ('0199a1b2-0000-7000-8000-000000000011', $1, $3, 'request', '2026-11-22T23:59:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000012', $1, $3, 'request', '2026-11-22T20:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000013', $1, $3, 'request', '2026-11-24T10:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000014', $1, $4, 'request', '2026-11-25T10:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000015', $1, $3, 'request', '2026-11-26T10:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000016', $1, $3, 'request', '2026-11-26T10:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000017', $1, $3, 'request', '2026-08-01T10:00:00', NULL),
        ('0199a1b2-0000-7000-8000-000000000021', $1, $4, 'reply', '2026-11-23T00:00:00', '0199a1b2-0000-7000-8000-000000000011'),
        ('0199a1b2-0000-7000-8000-000000000022', $1, $4, 'reply', '2026-11-22T21:00:00', '0199a1b2-0000-7000-8000-000000000012'),
        ('0199a1b2-0000-7000-8000-000000000023', $1, $4, 'reply', '2026-11-24T00:00:00', '0199a1b2-0000-7000-8000-000000000012'),
        ('0199a1b2-0000-7000-8000-000000000024', $1, $4, 'reply', '2026-11-24T10:02:00', '0199a1b2-0000-7000-8000-000000000013'),
        ('0199a1b2-0000-7000-8000-000000000025', $1, $4, 'reply', '2026-11-24T10:06:00', '0199a1b2-0000-7000-8000-000000000013'),
        ('0199a1b2-0000-7000-8000-000000000026', $1, $3, 'reply', '2026-11-25T10:05:00', '0199a1b2-0000-7000-8000-000000000014'),
        ('0199a1b2-0000-7000-8000-000000000027', $1, $4, 'reply', '2026-11-30T15:01:00', '0199a1b2-0000-7000-8000-000000000016'),
        ('0199a1b2-0000-7000-8000-000000000028', $1, $4, 'reply', '2026-11-24T00:00:00', '0199a1b2-0000-7000-8000-000000000017'),
        ('0199a1b2-0000-7000-8000-000000000029', $2, $4, 'reply', '2026-11-22T23:59:01', '0199a1b2-0000-7000-8000-000000000011')
      ) AS fixture (id, organization_id, author_user_id, kind, created_at, reply_to_message_id)
    `,
        [organizationId, otherOrganizationId, firstUserId, secondUserId]
      );
      await client.query(
        `
      INSERT INTO session_mesh_deliveries (
        id, organization_id, message_id, recipient_user_id, recipient_agent_id,
        relevance, queued_at, delivered_at
      ) VALUES
        ('0199a1b2-0000-7000-8000-000000000031', $1, '0199a1b2-0000-7000-8000-000000000021', $2, 'peer-a', '{"symbolOverlap":["ISS-1"]}', $4, $4),
        ('0199a1b2-0000-7000-8000-000000000032', $1, '0199a1b2-0000-7000-8000-000000000026', $3, 'peer-b', '{}', $4, $4)
    `,
        [organizationId, firstUserId, secondUserId, from.toISOString()]
      );
      await client.query(
        `
      INSERT INTO session_mesh_metric_events VALUES
        ($1, $3, '0199a1b2-0000-7000-8000-000000000021', 'delivery_useful', '{}', '2026-11-30T15:30:00'),
        ($1, $3, '0199a1b2-0000-7000-8000-000000000021', 'delivery_useful', '{}', '2026-11-30T15:31:00'),
        ($1, $4, '0199a1b2-0000-7000-8000-000000000026', 'delivery_not_useful', '{}', '2026-11-24T12:00:00'),
        ($1, $4, '0199a1b2-0000-7000-8000-000000000026', 'conflict_resolved', '{}', '2026-11-24T12:01:00'),
        ($1, $3, '0199a1b2-0000-7000-8000-000000000021', 'coordination_overhead', '{"coordinationOverheadMs":100}', '2026-11-24T12:00:00'),
        ($1, $4, '0199a1b2-0000-7000-8000-000000000021', 'delivery_cant_tell', '{}', '2026-11-24T12:00:00'),
        ($2, $3, '0199a1b2-0000-7000-8000-000000000021', 'delivery_cant_tell', '{}', '2026-11-24T12:00:00')
    `,
        [organizationId, otherOrganizationId, firstUserId, secondUserId]
      );

      const organization = await readSessionMeshInsights(organizationId, {
        from,
        to,
      });
      const firstUser = await readSessionMeshInsights(
        organizationId,
        { from, to },
        firstUserId
      );
      const secondUser = await readSessionMeshInsights(
        organizationId,
        { from, to },
        secondUserId
      );
      const otherOrganization = await readSessionMeshInsights(
        otherOrganizationId,
        { from, to }
      );

      expect(organization.requestResponseLatencyMs).toBe(160_000);
      expect(firstUser.requestResponseLatencyMs).toBe(90_000);
      expect(secondUser.requestResponseLatencyMs).toBe(300_000);
      expect(otherOrganization.requestResponseLatencyMs).toBeNull();
      expect(organization.deliveries).toMatchObject({
        delivered: 2,
        useful: 1,
        notUseful: 1,
        cantTell: 0,
        conflictsResolved: 1,
      });
      expect(firstUser.deliveries).toMatchObject({
        delivered: 1,
        useful: 1,
        notUseful: 0,
        cantTell: 0,
      });
      expect(secondUser.deliveries).toMatchObject({
        delivered: 1,
        useful: 0,
        notUseful: 1,
        conflictsResolved: 1,
      });
      expect(otherOrganization.deliveries.delivered).toBe(0);
      expect(organization.coordinationOverheadMs).toBe(100);
      expect(firstUser.coordinationOverheadMs).toBe(100);
      expect(secondUser.coordinationOverheadMs).toBeNull();
      expect(meshDbState.db.$queryRaw).toHaveBeenCalledTimes(20);

      await client.query(
        `
        INSERT INTO session_mesh_messages (
          id, organization_id, author_user_id, kind, created_at, reply_to_message_id,
          idempotency_key, repository, revision, summary, expires_at
        )
        SELECT md5('perf-reply-' || i::text)::uuid, $1, $2, 'reply',
          '2026-11-24T12:00:00'::timestamp + i * interval '1 second',
          '0199a1b2-0000-7000-8000-000000000011'::uuid,
          'perf-reply-' || i::text, 'example/shared', 'sha', 'fixture', '2027-01-01'::timestamp
        FROM generate_series(1, 10000) i
      `,
        [organizationId, secondUserId]
      );
      await client.query(
        `
        INSERT INTO session_mesh_metric_events
        SELECT $1, $2, '0199a1b2-0000-7000-8000-000000000021'::uuid,
          'coordination_overhead', '{}', '2026-11-24T12:00:00'::timestamp
        FROM generate_series(1, 10000)
      `,
        [organizationId, firstUserId]
      );
      await client.query(
        "ANALYZE session_mesh_messages; ANALYZE session_mesh_metric_events"
      );
      const totalsQuery: Prisma.Sql = meshDbState.db.$queryRaw.mock.calls[0][0];
      const explanation = await client.query<{ "QUERY PLAN": unknown }>(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${totalsQuery.text}`,
        totalsQuery.values.map((value) =>
          value instanceof Date ? value.toISOString() : value
        )
      );
      const [plan] = z
        .array(z.object({ Plan: queryPlanNodeSchema }))
        .parse(explanation.rows[0]["QUERY PLAN"]);
      const nodes = flattenPlan(plan.Plan);
      const replyScans = nodes.filter((node) => node.Alias === "reply");
      const judgmentScans = nodes.filter((node) => node.Alias === "event");
      expect(replyScans).toHaveLength(1);
      expect(replyScans[0]["Index Name"]).toBe(FIRST_REPLY_INDEX);
      expect(replyScans[0]["Actual Rows"]).toBeLessThanOrEqual(1);
      expect(judgmentScans).toHaveLength(1);
      expect(judgmentScans[0]["Actual Rows"]).toBeLessThanOrEqual(6);
    });
  }
);

const FIRST_REPLY_INDEX =
  "session_mesh_messages_organization_id_reply_to_message_id_c_idx";

type QueryPlanNode = {
  Alias?: string;
  "Index Name"?: string;
  "Actual Rows": number;
  Plans?: QueryPlanNode[];
};

const queryPlanNodeSchema: z.ZodType<QueryPlanNode> = z.lazy(() =>
  z.object({
    Alias: z.string().optional(),
    "Index Name": z.string().optional(),
    "Actual Rows": z.number(),
    Plans: z.array(queryPlanNodeSchema).optional(),
  })
);

function flattenPlan(node: QueryPlanNode): QueryPlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(flattenPlan)];
}
