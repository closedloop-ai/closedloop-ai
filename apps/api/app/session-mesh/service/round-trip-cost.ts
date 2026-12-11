import { Prisma, withDb } from "@repo/database";
import { z } from "zod";

const summarySchema = z.object({
  roundTrips: z.number().int().nonnegative(),
  pricedRoundTrips: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative().nullable(),
});
export type SessionMeshRoundTripCost = {
  costPerRoundTripUsd: number | null;
  roundTrips: number;
  pricedRoundTrips: number;
};

export async function readRoundTripCost(
  organizationId: string,
  from: Date,
  to: Date,
  userId?: string
): Promise<SessionMeshRoundTripCost> {
  const rows = await withDb((db) =>
    db.$queryRaw(
      sessionMeshRoundTripCostQuery(organizationId, from, to, userId)
    )
  );
  const summary = z.array(summarySchema).length(1).parse(rows)[0];
  return {
    costPerRoundTripUsd: meanCost(
      summary.estimatedCostUsd,
      summary.pricedRoundTrips
    ),
    roundTrips: summary.roundTrips,
    pricedRoundTrips: summary.pricedRoundTrips,
  };
}

function meanCost(total: number | null, priced: number): number | null {
  if (!(typeof total === "number" && Number.isFinite(total) && total >= 0)) {
    return null;
  }
  if (!(Number.isFinite(priced) && priced > 0)) {
    return null;
  }
  const mean = total / priced;
  return Number.isFinite(mean) ? mean : null;
}

function sessionMeshRoundTripCostQuery(
  organizationId: string,
  from: Date,
  to: Date,
  userId?: string
): Prisma.Sql {
  return Prisma.sql`
    SELECT COUNT(*)::double precision AS "roundTrips",
           COUNT(e.estimated_cost)::double precision AS "pricedRoundTrips",
           SUM(e.estimated_cost)::double precision AS "estimatedCostUsd"
    FROM agent_session_token_events e
    JOIN session_detail s ON s.artifact_id = e.agent_session_id
    JOIN artifacts a ON a.id = s.artifact_id
    WHERE a.organization_id = ${organizationId}::uuid
      AND e.event_created_at BETWEEN ${from} AND ${to}
      ${userId ? Prisma.sql`AND a.created_by_id = ${userId}::uuid` : Prisma.empty}
  `;
}
