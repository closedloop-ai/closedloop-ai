import { Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import { sessionMeshCoordination } from "./coordination";
import { sessionMeshImpactRetention } from "./impact-retention";
import { sessionMeshImpactRollup } from "./impact-rollup";

const PAGE_SIZE = 500;
const ORGANIZATIONS_PER_RUN = 10;
const CACHE_SWEEP_BATCH = 1000;
const pageValidator = z.array(
  z.object({ count: z.number(), lastId: z.string().uuid().nullable() })
);
const cursorValidator = z.object({
  startedAt: z.string().datetime(),
  messages: z.string().uuid().optional(),
  deliveries: z.string().uuid().optional(),
  feedback: z.string().uuid().optional(),
  messagesDone: z.boolean().default(false),
  deliveriesDone: z.boolean().default(false),
  feedbackDone: z.boolean().default(false),
});
const sources = [
  {
    key: "messages",
    done: "messagesDone",
    table: Prisma.raw("session_mesh_messages"),
    project: Prisma.raw("mesh_impact_message"),
  },
  {
    key: "deliveries",
    done: "deliveriesDone",
    table: Prisma.raw("session_mesh_deliveries"),
    project: Prisma.raw("mesh_impact_delivery"),
  },
  {
    key: "feedback",
    done: "feedbackDone",
    table: Prisma.raw("session_mesh_metric_events"),
    project: Prisma.raw("mesh_impact_feedback"),
  },
] as const;

export const sessionMeshImpactMaintenance = {
  async run(now = new Date(), deadline = Date.now() + 40_000) {
    const coordination = await sessionMeshCoordination.drain(
      Math.min(deadline, Date.now() + 5000)
    );
    const rollup = await sessionMeshImpactRollup.run(
      Math.min(deadline, Date.now() + 20_000)
    );
    const organizations = await withDb((db) =>
      db.sessionMeshImpactState.findMany({
        where: { coverageFrom: null },
        select: { organizationId: true },
        orderBy: [{ backfillAt: "asc" }, { organizationId: "asc" }],
        take: ORGANIZATIONS_PER_RUN,
      })
    );
    for (const { organizationId } of organizations) {
      if (Date.now() + 500 >= deadline) {
        break;
      }
      try {
        await backfillOrganization(organizationId, now, deadline);
        const invalid = await withDb((db) =>
          db.sessionMeshImpactFact.findFirst({
            where: { organizationId, invalidReason: { not: null } },
            select: { sourceKey: true },
          })
        );
        if (invalid) {
          reportSessionMeshImpactEvidenceInvalid({
            organizationId,
            sourceKey: invalid.sourceKey,
          });
        }
      } catch (error) {
        log.error("session_mesh_impact_backfill_failed", {
          organizationId,
          error: parseError(error),
        });
        await withDb((db) =>
          db.sessionMeshImpactState.updateMany({
            where: { organizationId },
            data: { backfillAt: now },
          })
        );
      }
    }
    await withDb.tx(
      async (db) => {
        await db.$executeRaw`SET LOCAL statement_timeout = '1000ms'`;
        return db.$executeRaw(Prisma.sql`
      DELETE FROM session_mesh_impact_cache WHERE (organization_id,cache_key) IN (
        SELECT organization_id,cache_key FROM session_mesh_impact_cache
        WHERE expires_at < ${new Date(now.getTime() - 300_000)}
        ORDER BY expires_at LIMIT ${CACHE_SWEEP_BATCH}
      )
    `);
      },
      { timeout: 1500 }
    );
    const retention = await sessionMeshImpactRetention.sweep(now);
    const coordinationExpired = await withDb.tx(
      async (db) => {
        await db.$executeRaw`SET LOCAL statement_timeout = '2000ms'`;
        return sessionMeshCoordination.sweep(now);
      },
      { timeout: 2500 }
    );
    return {
      organizations: organizations.length,
      coordination,
      rollup,
      retention,
      coordinationExpired,
    };
  },
};

function backfillOrganization(
  organizationId: string,
  now: Date,
  deadline: number
) {
  const budget = Math.max(1, Math.min(2000, deadline - Date.now()));
  return withDb.tx(
    async (db) => {
      await db.$executeRaw`SELECT set_config('statement_timeout',${String(budget)},true)`;
      const locks = z.array(z.object({ acquired: z.boolean() })).parse(
        await db.$queryRaw(Prisma.sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`mesh-impact-backfill:${organizationId}`},0)) AS acquired
    `)
      );
      if (!locks[0]?.acquired) {
        return;
      }
      const state = await db.sessionMeshImpactState.findUnique({
        where: { organizationId },
      });
      if (!state || state.coverageFrom) {
        return;
      }
      const cursors = cursorValidator.parse({
        startedAt: now.toISOString(),
        ...z.record(z.string(), z.unknown()).parse(state.cursors),
      });
      for (const source of sources) {
        if (cursors[source.done]) {
          continue;
        }
        const after = cursors[source.key];
        const page = pageValidator.parse(
          await db.$queryRaw(Prisma.sql`
        WITH selected AS MATERIALIZED (
          SELECT id FROM ${source.table} WHERE organization_id=${organizationId}::uuid
            ${after ? Prisma.sql`AND id>${after}::uuid` : Prisma.empty}
          ORDER BY id LIMIT ${PAGE_SIZE}
        ), processed AS MATERIALIZED (
          SELECT id,${source.project}(id) AS projected FROM selected
        ) SELECT COUNT(projected)::double precision AS count,MAX(id::text) AS "lastId" FROM processed
      `)
        )[0];
        if (page?.lastId) {
          cursors[source.key] = page.lastId;
        }
        cursors[source.done] = (page?.count ?? 0) < PAGE_SIZE;
      }
      await db.sessionMeshImpactState.update({
        select: { organizationId: true },
        where: { organizationId },
        data: {
          cursors,
          backfillAt: now,
          generation: { increment: 1 },
          ...(cursors.messagesDone &&
          cursors.deliveriesDone &&
          cursors.feedbackDone
            ? {
                coverageFrom: new Date(
                  new Date(cursors.startedAt).getTime() - 90 * 86_400_000
                ),
              }
            : {}),
        },
      });
    },
    { timeout: budget + 250, maxWait: Math.min(500, budget) }
  );
}
