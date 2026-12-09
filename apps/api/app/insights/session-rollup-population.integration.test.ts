import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { SESSIONS_SURFACE_DATE_FIELD } from "@/app/agent-sessions/service/session-date-field";
import { compileSessionSummaryCohorts } from "@/app/agent-sessions/service/session-summary-cohort";
import { readSessionSummaryTotals } from "@/app/agent-sessions/service/session-summary-sql";
import type { AgentSessionUsageQuery } from "@/app/agent-sessions/validators";
import { resolvePeriodRange } from "@/app/insights/service/period";
import type { InsightsScopeContext } from "@/app/insights/service/scope";
import {
  countSessions,
  fetchSessionRollup,
  sumSessionCost,
} from "@/app/insights/service/session-queries";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const WINDOW_START = new Date("2026-06-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-06-30T00:00:00.000Z");
const IN_WINDOW = new Date("2026-06-10T12:00:00.000Z");
const LATE_IN_WINDOW = new Date("2026-06-15T12:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-01-15T12:00:00.000Z");
const SESSION_COST_USD = 1;
const ALL_TIME_NOW = new Date("2026-06-20T12:00:00.000Z");
const AFTER_ALL_TIME_END = new Date("2026-06-21T06:00:00.000Z");

const OWNER_IN_WINDOW = "owner-in-window";
const OWNER_STARTED_BEFORE = "owner-started-before";
const OWNER_FULLY_OUTSIDE = "owner-fully-outside";
const COLLEAGUE_IN_WINDOW = "colleague-in-window";
const OWNER_FUTURE_ACTIVITY = "owner-future-activity";

const OWNER_EMAIL = "rollup.owner@example.test";
const COLLEAGUE_EMAIL = "rollup.colleague@example.test";

type Seeded = {
  organizationId: string;
  ownerId: string;
};

describeIfDb(
  "ISS-10413 AC-2: the Sessions KPI read narrows on date and owner",
  () => {
    it("counts only sessions this user was active in inside the window", async () => {
      const rollup = await withCorpus((seeded) =>
        fetchSessionRollup(meContext(seeded), {
          start: WINDOW_START,
          end: WINDOW_END,
        })
      );

      expect(rollup.sessionCount).toBe(2);
    });

    it("widens to the colleague's session under organization scope, and no further", async () => {
      const rollup = await withCorpus((seeded) =>
        fetchSessionRollup(orgContext(seeded), {
          start: WINDOW_START,
          end: WINDOW_END,
        })
      );

      expect(rollup.sessionCount).toBe(3);
    });

    it("answers differently for the two scopes on one corpus", async () => {
      const { me, org } = await withCorpus(async (seeded) => ({
        me: await fetchSessionRollup(meContext(seeded), {
          start: WINDOW_START,
          end: WINDOW_END,
        }),
        org: await fetchSessionRollup(orgContext(seeded), {
          start: WINDOW_START,
          end: WINDOW_END,
        }),
      }));

      expect(org.sessionCount).toBeGreaterThan(me.sessionCount);
    });
  }
);

describeIfDb(
  "ISS-10604: the list and the KPI window on the same activity column",
  () => {
    it("pins the shared Sessions window basis independently of the predicate", () => {
      expect(SESSIONS_SURFACE_DATE_FIELD).toBe("lastActivityAt");
    });

    it("counts the started-before, active-inside session on BOTH sides", async () => {
      const { listCount, kpiCount } = await withCorpus(async (seeded) => {
        return {
          listCount: await listTotal(
            { organizationId: seeded.organizationId },
            {
              startDate: WINDOW_START.toISOString(),
              endDate: WINDOW_END.toISOString(),
            }
          ),
          kpiCount: (
            await fetchSessionRollup(orgContext(seeded), {
              start: WINDOW_START,
              end: WINDOW_END,
            })
          ).sessionCount,
        };
      });

      expect(listCount).toBe(3);
      expect(kpiCount).toBe(3);
    });

    it("agrees over a window the straddling session still straddles", async () => {
      const narrowStart = new Date("2026-06-11T00:00:00.000Z");
      const { listCount, kpiCount } = await withCorpus(async (seeded) => {
        return {
          listCount: await listTotal(
            { organizationId: seeded.organizationId },
            {
              startDate: narrowStart.toISOString(),
              endDate: WINDOW_END.toISOString(),
            }
          ),
          kpiCount: (
            await fetchSessionRollup(orgContext(seeded), {
              start: narrowStart,
              end: WINDOW_END,
            })
          ).sessionCount,
        };
      });

      expect(listCount).toBe(1);
      expect(kpiCount).toBe(1);
    });

    it("counts and prices a session whose activity is exactly the window's end", async () => {
      const { rollupCount, priorCount, cost } = await withCorpus(
        async (seeded) => ({
          rollupCount: (
            await fetchSessionRollup(orgContext(seeded), {
              start: WINDOW_START,
              end: IN_WINDOW,
            })
          ).sessionCount,
          priorCount: await countSessions(
            orgContext(seeded),
            WINDOW_START,
            IN_WINDOW
          ),
          cost: await sumSessionCost(orgContext(seeded), {
            start: WINDOW_START,
            end: IN_WINDOW,
          }),
        })
      );

      expect(rollupCount).toBe(2);
      expect(priorCount).toBe(rollupCount);
      expect(cost).toBe(rollupCount * SESSION_COST_USD);
    });

    it("counts and prices a session last active after the all-time end, as the list does (ISS-12263)", async () => {
      const range = resolvePeriodRange(InsightsPeriod.All, ALL_TIME_NOW);
      expect(AFTER_ALL_TIME_END.getTime()).toBeGreaterThan(range.end.getTime());
      const { listCount, kpiCount, cost } = await withCorpus(async (seeded) => {
        return {
          listCount: await listTotal(
            { organizationId: seeded.organizationId },
            {}
          ),
          kpiCount: (
            await fetchSessionRollup(orgContext(seeded), range.sessionsWindow)
          ).sessionCount,
          cost: await sumSessionCost(orgContext(seeded), range.sessionsWindow),
        };
      }, AFTER_ALL_TIME_END);

      expect(listCount).toBe(5);
      expect(kpiCount).toBe(listCount);
      expect(cost).toBe(listCount * SESSION_COST_USD);
    });

    it("scopes the list count to the viewer the same way the KPI does", async () => {
      const listCount = await withCorpus((seeded) =>
        listTotal(
          {
            organizationId: seeded.organizationId,
            viewerId: seeded.ownerId,
          },
          {
            startDate: WINDOW_START.toISOString(),
            endDate: WINDOW_END.toISOString(),
            viewerScope: AgentSessionViewerScope.Self,
          }
        )
      );

      expect(listCount).toBe(2);
    });
  }
);

async function listTotal(
  scope: { organizationId: string; viewerId?: string },
  filters: AgentSessionUsageQuery
): Promise<number> {
  const { cohort } = await compileSessionSummaryCohorts({ ...scope, filters });
  return (await readSessionSummaryTotals(cohort))._count._all;
}

function meContext(seeded: Seeded): InsightsScopeContext {
  return {
    organizationId: seeded.organizationId,
    userId: seeded.ownerId,
    scope: InsightsScope.Me,
  };
}

function orgContext(seeded: Seeded): InsightsScopeContext {
  return {
    organizationId: seeded.organizationId,
    userId: seeded.ownerId,
    scope: InsightsScope.Org,
  };
}

function withCorpus<T>(
  read: (seeded: Seeded) => Promise<T>,
  futureLastActivityAt?: Date
): Promise<T> {
  return autoRollbackTransaction(async () => {
    const seeded = await seedCorpus(futureLastActivityAt);
    await seedCorpus();
    return await read(seeded);
  });
}

async function seedCorpus(futureLastActivityAt?: Date): Promise<Seeded> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId, {
    email: OWNER_EMAIL,
    firstName: null,
    lastName: null,
  });
  const colleague = await createTestUser(organizationId, {
    email: COLLEAGUE_EMAIL,
    firstName: null,
    lastName: null,
  });

  await withDb(async (db) => {
    const computeTarget = await db.computeTarget.create({
      data: {
        organizationId,
        userId: owner.id,
        machineName: `session-rollup-${organizationId}`,
        platform: "darwin",
      },
      select: { id: true },
    });

    const createSession = async (
      userId: string,
      label: string,
      startedAt: Date,
      lastActivityAt: Date
    ) => {
      const artifact = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.SESSION,
          name: `session-rollup-${label}`,
          status: SESSION_STATUS.INACTIVE,
          createdById: userId,
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: artifact.id,
          computeTargetId: computeTarget.id,
          externalSessionId: `session-rollup-ext-${artifact.id}`,
          harness: "claude",
          sessionStartedAt: startedAt,
          sessionUpdatedAt: lastActivityAt,
          lastActivityAt,
          estimatedCost: SESSION_COST_USD,
        },
        select: { artifactId: true },
      });
    };

    await createSession(owner.id, OWNER_IN_WINDOW, IN_WINDOW, IN_WINDOW);
    await createSession(
      owner.id,
      OWNER_STARTED_BEFORE,
      BEFORE_WINDOW,
      LATE_IN_WINDOW
    );
    await createSession(
      owner.id,
      OWNER_FULLY_OUTSIDE,
      BEFORE_WINDOW,
      BEFORE_WINDOW
    );
    await createSession(
      colleague.id,
      COLLEAGUE_IN_WINDOW,
      IN_WINDOW,
      IN_WINDOW
    );
    if (futureLastActivityAt) {
      await createSession(
        owner.id,
        OWNER_FUTURE_ACTIVITY,
        futureLastActivityAt,
        futureLastActivityAt
      );
    }
  });

  return { organizationId, ownerId: owner.id };
}
