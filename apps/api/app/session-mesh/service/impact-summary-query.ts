import { Prisma } from "@repo/database";

export function meshImpactSummaryQuery(
  organizationId: string,
  from: Date,
  to: Date,
  userId?: string
) {
  return Prisma.sql`
    WITH boundaries AS (
      SELECT CASE WHEN date_trunc('hour', ${from}::timestamp) = ${from}::timestamp
        THEN ${from}::timestamp ELSE date_trunc('hour',${from}::timestamp)+interval '1 hour' END AS first_hour,
        date_trunc('hour',${to}::timestamp) AS last_hour
    ), contributions AS (
      SELECT b.metric,b.value,b.observations,b.complete_observations,b.updated_at
      FROM session_mesh_impact_buckets b CROSS JOIN boundaries x
      WHERE b.organization_id=${organizationId}::uuid
        AND b.scope_key=${userId ?? "org"}
        AND b.bucket_at>=x.first_hour AND b.bucket_at<x.last_hour
      UNION ALL
      SELECT f.metric,CASE WHEN f.complete_observations=f.observations THEN COALESCE(f.value,0) ELSE 0 END,f.observations,f.complete_observations,f.updated_at
      FROM session_mesh_impact_applied_facts f CROSS JOIN boundaries x
      WHERE f.organization_id=${organizationId}::uuid
        ${userId ? Prisma.sql`AND f.user_id=${userId}::uuid` : Prisma.empty}
        AND f.occurred_at BETWEEN ${from} AND ${to}
        AND (f.occurred_at<x.first_hour OR f.occurred_at>=x.last_hour)
    )
    SELECT metric,SUM(value)::double precision AS value,
      SUM(observations)::double precision AS observations,
      SUM(complete_observations)::double precision AS "completeObservations",
      MAX(updated_at) AS "updatedAt"
    FROM contributions GROUP BY metric
  `;
}
