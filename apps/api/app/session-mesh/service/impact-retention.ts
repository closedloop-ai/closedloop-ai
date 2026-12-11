import { Prisma, withDb } from "@repo/database";

const RETENTION_MS = 90 * 86_400_000;
const PAGE_SIZE = 500;

export const sessionMeshImpactRetention = {
  sweep(now: Date) {
    const cutoff = new Date(now.getTime() - RETENTION_MS);
    return withDb.tx(
      async (db) => {
        await db.$executeRaw`SET LOCAL statement_timeout = '2000ms'`;
        const incidents = await db.$executeRaw(Prisma.sql`
        DELETE FROM session_mesh_avoidance_incidents WHERE id IN (
          SELECT id FROM (
            (SELECT id FROM session_mesh_avoidance_incidents
             WHERE delivered_at<${cutoff}
               AND (usage_claimed_until IS NULL OR usage_claimed_until<${now})
             ORDER BY delivered_at,id LIMIT ${PAGE_SIZE})
            UNION ALL
            (SELECT id FROM session_mesh_avoidance_incidents
             WHERE delivered_at IS NULL AND stopped_at<${cutoff}
               AND (usage_claimed_until IS NULL OR usage_claimed_until<${now})
             ORDER BY stopped_at,id LIMIT ${PAGE_SIZE})
          ) expired LIMIT ${PAGE_SIZE}
        )
      `);
        const observations = await db.$executeRaw(Prisma.sql`
        DELETE FROM session_mesh_target_conflict_observations WHERE id IN (
          SELECT o.id FROM session_mesh_target_conflict_observations o
          WHERE o.observed_at<${cutoff} AND NOT (
            o.episode_started AND EXISTS (
              SELECT 1 FROM session_mesh_target_conflict_states s
              WHERE s.organization_id=o.organization_id
                AND s.pull_request_detail_id=o.pull_request_detail_id
                AND s.open_episode_key=o.episode_key
            )
          ) ORDER BY o.observed_at,o.id LIMIT ${PAGE_SIZE}
        )
      `);
        const facts = await db.$executeRaw(Prisma.sql`
        DELETE FROM session_mesh_impact_facts WHERE (organization_id,source_key,metric) IN (
          SELECT organization_id,source_key,metric FROM session_mesh_impact_facts
          WHERE occurred_at<${cutoff} ORDER BY occurred_at LIMIT ${PAGE_SIZE}
        )
      `);
        const buckets = await db.$executeRaw(Prisma.sql`
        DELETE FROM session_mesh_impact_buckets WHERE (organization_id,scope_key,bucket_at,metric) IN (
          SELECT organization_id,scope_key,bucket_at,metric FROM session_mesh_impact_buckets
          WHERE bucket_at<date_trunc('hour',${cutoff}::timestamp)
            AND observations=0 AND complete_observations=0 AND value=0
          ORDER BY bucket_at LIMIT ${PAGE_SIZE}
        )
      `);
        return { incidents, observations, facts, buckets };
      },
      { timeout: 10_000 }
    );
  },
};
