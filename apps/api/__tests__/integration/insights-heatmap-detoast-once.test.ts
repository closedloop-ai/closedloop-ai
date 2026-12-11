import { randomBytes } from "node:crypto";
import { Harness } from "@repo/api/src/types/agent-component";
import { InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { fetchActivityHeatmap } from "@/app/insights/lib/activity-heatmap";
import { sessionScopeSql } from "@/app/insights/service/scope";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);

const TREND_START = new Date("2026-06-01T00:00:00.000Z");
const TREND_END = new Date("2026-06-30T23:59:59.999Z");
const SESSION_STARTED_AT = new Date("2026-06-10T09:00:00.000Z");
const HUMAN_TURNS_PER_SESSION = 3;
const SCOPED_SESSIONS = 4;
const OTHER_ORG_SESSIONS = 3;
const PADDING_ROWS = 200;

describe.skipIf(!hasDatabase)(
  "insights heatmap reads session metadata once (ISS-13153)",
  () => {
    it("detoasts each scoped session's metadata once", async () => {
      await autoRollbackTransaction(async () => {
        const scoped = await seedOrg(SCOPED_SESSIONS);
        await seedOrg(OTHER_ORG_SESSIONS);

        const reference = await toastBlocksFetched(() =>
          withDb(
            (db) =>
              db.$queryRaw`
              WITH scoped AS MATERIALIZED (
                SELECT metadata
                FROM session_detail
                WHERE artifact_id = ANY(${scoped.sessionIds}::uuid[])
              )
              SELECT count(*)::int AS n
              FROM scoped
              WHERE jsonb_typeof(metadata) IS NOT NULL
            `
          )
        );
        const read = await toastBlocksFetched(() =>
          fetchActivityHeatmap(
            sessionScopeSql({
              organizationId: scoped.organizationId,
              userId: scoped.userId,
              scope: InsightsScope.Org,
            }),
            "UTC",
            TREND_START,
            TREND_END
          )
        );

        expect(reference.blocks).toBeGreaterThan(0);
        expect(read.blocks).toBe(reference.blocks);
        const { cells } = read.result;
        expect(cells.reduce((sum, cell) => sum + cell.human, 0)).toBe(12);
        expect(cells.reduce((sum, cell) => sum + cell.agent, 0)).toBe(0);
      });
    });
  }
);

async function toastBlocksFetched<T>(
  fn: () => Promise<T>
): Promise<{ result: T; blocks: number }> {
  const before = await readToastBlocksFetched();
  const result = await fn();
  return { result, blocks: (await readToastBlocksFetched()) - before };
}

async function readToastBlocksFetched(): Promise<number> {
  const [row] = await withDb(
    (db) =>
      db.$queryRaw<{ n: bigint }[]>`
      SELECT pg_stat_get_xact_blocks_fetched(c.reltoastrelid) AS n
      FROM pg_class c
      WHERE c.oid = 'session_detail'::regclass
    `
  );
  return Number(row.n);
}

async function seedOrg(sessions: number): Promise<{
  organizationId: string;
  userId: string;
  sessionIds: string[];
}> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        machineName: `heatmap-detoast-${organizationId}`,
        organizationId,
        platform: "darwin",
        userId: user.id,
      },
      select: { id: true },
    })
  );
  const sessionIds: string[] = [];
  for (let s = 0; s < sessions; s++) {
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          createdById: user.id,
          name: `Heatmap detoast session ${s}`,
          organizationId,
          projectId,
          status: SESSION_STATUS.INACTIVE,
          type: ArtifactType.SESSION,
        },
        select: { id: true },
      })
    );
    await withDb((db) =>
      db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: artifact.id,
          computeTargetId: computeTarget.id,
          externalSessionId: `session-${artifact.id}`,
          harness: Harness.Claude,
          model: "claude-opus-4",
          sessionStartedAt: SESSION_STARTED_AT,
          lastActivityAt: SESSION_STARTED_AT,
          sessionUpdatedAt: SESSION_STARTED_AT,
          metadata: sessionMetadata() as Prisma.InputJsonValue,
        },
        select: { artifactId: true },
      })
    );
    sessionIds.push(artifact.id);
  }
  return { organizationId, userId: user.id, sessionIds };
}

function sessionMetadata(): Record<string, unknown> {
  const humanTurns = Array.from(
    { length: HUMAN_TURNS_PER_SESSION },
    (_, n) => ({
      role: "human",
      timestamp: new Date(
        SESSION_STARTED_AT.getTime() + n * 3_600_000
      ).toISOString(),
    })
  );
  const padding = Array.from({ length: PADDING_ROWS }, () => ({
    role: "system",
    text: randomBytes(32).toString("hex"),
  }));
  return {
    entrypoint: "cli",
    permissionMode: "default",
    messages: [...humanTurns, ...padding],
  };
}
