import { Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { z } from "zod";

const pageValidator = z.array(
  z.object({ sourceKey: z.string(), metric: z.string() })
);
const appliedValidator = z.array(
  z.object({ count: z.number().int().nonnegative().max(100) })
);
const ENROLLMENT_ORGANIZATION_BATCH = 10;
const ENROLLMENT_BATCH = 500;

export const sessionMeshImpactRollup = {
  async run(deadline: number) {
    const organizations = await withDb((db) =>
      db.sessionMeshImpactState.findMany({
        where: { appliedBackfillAt: null },
        select: { organizationId: true },
        orderBy: [{ backfillAt: "asc" }, { organizationId: "asc" }],
        take: ENROLLMENT_ORGANIZATION_BATCH,
      })
    );
    for (const { organizationId } of organizations) {
      if (Date.now() + 1000 >= deadline) {
        break;
      }
      try {
        await enrollExistingFacts(organizationId);
      } catch (error) {
        log.error("session_mesh_impact_enrollment_failed", {
          organizationId,
          error: parseError(error),
        });
        await withDb((db) =>
          db.sessionMeshImpactState.updateMany({
            where: { organizationId },
            data: { backfillAt: new Date() },
          })
        );
      }
    }
    let processed = 0;
    for (let batch = 0; batch < 20 && Date.now() + 500 < deadline; batch++) {
      const remaining = Math.min(2000, deadline - Date.now());
      const result = await withDb.tx(
        async (db) => {
          await db.$executeRaw`SELECT set_config('statement_timeout',${String(remaining)},true)`;
          return (
            appliedValidator.parse(
              await db.$queryRaw`SELECT mesh_impact_apply_batch(100) AS count`
            )[0]?.count ?? 0
          );
        },
        { timeout: remaining + 250 }
      );
      processed += result;
      if (result < 100) {
        break;
      }
    }
    return { processed };
  },
};

function enrollExistingFacts(organizationId: string) {
  return withDb.tx(
    async (db) => {
      await db.$executeRaw`SET LOCAL statement_timeout = '1000ms'`;
      const state = await db.sessionMeshImpactState.findUnique({
        where: { organizationId },
      });
      if (!state || state.appliedBackfillAt) {
        return;
      }
      const after =
        state.appliedBackfillSourceKey !== null &&
        state.appliedBackfillMetric !== null
          ? Prisma.sql`AND (source_key,metric)>(${state.appliedBackfillSourceKey},${state.appliedBackfillMetric})`
          : Prisma.empty;
      const page = pageValidator.parse(
        await db.$queryRaw(Prisma.sql`
      SELECT source_key AS "sourceKey",metric FROM session_mesh_impact_facts
      WHERE organization_id=${organizationId}::uuid ${after}
      ORDER BY source_key,metric LIMIT ${ENROLLMENT_BATCH}
    `)
      );
      if (page.length > 0) {
        await db.sessionMeshImpactDirtyFact.createMany({
          data: page.map(({ sourceKey, metric }) => ({
            organizationId,
            sourceKey,
            metric,
          })),
          skipDuplicates: true,
        });
      }
      const last = page.at(-1);
      await db.sessionMeshImpactState.update({
        select: { organizationId: true },
        where: { organizationId },
        data: {
          backfillAt: new Date(),
          ...(last
            ? {
                appliedBackfillSourceKey: last.sourceKey,
                appliedBackfillMetric: last.metric,
              }
            : {}),
          ...(page.length < ENROLLMENT_BATCH
            ? { appliedBackfillAt: new Date() }
            : {}),
        },
      });
      if (page.length < 500) {
        await db.$executeRaw(Prisma.sql`
        UPDATE session_mesh_impact_state SET rolled_up_at=COALESCE(rolled_up_at,clock_timestamp())
        WHERE organization_id=${organizationId}::uuid AND NOT EXISTS (
          SELECT 1 FROM session_mesh_impact_dirty_facts WHERE organization_id=${organizationId}::uuid
        )
      `);
      }
    },
    { timeout: 2500 }
  );
}
