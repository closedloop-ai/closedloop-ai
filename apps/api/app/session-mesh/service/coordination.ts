import {
  Prisma,
  type SessionMeshCoordinationEvent,
  withDb,
} from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import { MeshCoordinationResolution } from "./coordination-evidence";
import {
  MeshCoordinationEvidenceError,
  projectMeshCoordinationEvent,
} from "./coordination-projector";

const PAGE_SIZE = 100;
const RETRY_MS = 5 * 60_000;
const SWEEP_BATCH = 500;
const lockValidator = z.array(z.object({ acquired: z.boolean() }));

export const sessionMeshCoordination = {
  async drain(deadline: number, now = () => new Date()) {
    let processed = 0;
    let linked = 0;
    let pending = 0;
    let errors = 0;
    if (now().getTime() >= deadline) {
      return { processed, linked, pending, errors };
    }
    const events = await withDb((db) =>
      db.sessionMeshCoordinationEvent.findMany({
        where: { resolvedAt: null, nextAttemptAt: { lte: now() } },
        orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
        take: PAGE_SIZE,
      })
    );
    for (const event of events) {
      const remaining = deadline - now().getTime();
      if (remaining < 300) {
        break;
      }
      try {
        const result = await projectOneCoordinationEvent(event, remaining, now);
        if (result !== undefined) {
          processed++;
          if (result === MeshCoordinationResolution.Linked) {
            linked++;
          }
          if (result === null) {
            pending++;
          }
        }
      } catch (error) {
        errors++;
        const invalid = error instanceof MeshCoordinationEvidenceError;
        if (invalid) {
          reportSessionMeshImpactEvidenceInvalid({
            organizationId: event.organizationId,
            coordinationEventId: event.id,
          });
        } else {
          log.error("session_mesh_coordination_projection_failed", {
            organizationId: event.organizationId,
            coordinationEventId: event.id,
            error: parseError(error),
          });
        }
        await withDb
          .tx(
            async (db) => {
              await db.$executeRaw(
                Prisma.sql`SELECT set_config('statement_timeout','150',true)`
              );
              return db.sessionMeshCoordinationEvent.updateMany({
                where: {
                  id: event.id,
                  organizationId: event.organizationId,
                  resolvedAt: null,
                },
                data: {
                  nextAttemptAt: new Date(now().getTime() + RETRY_MS),
                  ...(invalid ? { evidenceInvalid: true } : {}),
                },
              });
            },
            { timeout: 200, maxWait: 50 }
          )
          .catch((settleError) => {
            log.error("session_mesh_coordination_retry_settlement_failed", {
              organizationId: event.organizationId,
              coordinationEventId: event.id,
              error: parseError(settleError),
            });
          });
      }
    }
    return { processed, linked, pending, errors };
  },

  sweep(now = new Date()) {
    const cutoff = new Date(now.getTime() - 90 * 86_400_000);
    return withDb((db) =>
      db.$executeRaw(Prisma.sql`
      DELETE FROM session_mesh_coordination_events WHERE id IN (
        SELECT id FROM session_mesh_coordination_events WHERE latest_observed_at<${cutoff}
        ORDER BY latest_observed_at,id LIMIT ${SWEEP_BATCH}
      )
    `)
    );
  },
};

function projectOneCoordinationEvent(
  event: SessionMeshCoordinationEvent,
  remaining: number,
  now: () => Date
) {
  const statementBudget = Math.max(1, Math.min(750, remaining - 250));
  return withDb.tx(
    async (db) => {
      await db.$executeRaw(
        Prisma.sql`SELECT set_config('statement_timeout',${String(statementBudget)},true)`
      );
      const locks = lockValidator.parse(
        await db.$queryRaw(Prisma.sql`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`mesh-coordination:${event.organizationId}:${event.id}`},0)) AS acquired
    `)
      );
      if (!locks[0]?.acquired) {
        return undefined;
      }
      const current = await db.sessionMeshCoordinationEvent.findFirst({
        where: {
          id: event.id,
          organizationId: event.organizationId,
          resolvedAt: null,
          nextAttemptAt: { lte: now() },
        },
      });
      if (!current) {
        return undefined;
      }
      const resolution = await projectMeshCoordinationEvent(db, current, now());
      if (!resolution) {
        await db.sessionMeshCoordinationEvent.updateMany({
          where: {
            id: event.id,
            organizationId: event.organizationId,
            resolvedAt: null,
          },
          data: {
            nextAttemptAt: new Date(now().getTime() + RETRY_MS),
            evidenceInvalid: false,
          },
        });
      }
      return resolution;
    },
    { timeout: statementBudget, maxWait: 50 }
  );
}
