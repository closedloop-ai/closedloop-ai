import { Harness } from "@repo/api/src/types/agent-component";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { listSessionsByArtifactIds } from "@/app/agent-sessions/service/list-by-artifact-ids";
import type {
  SessionListInput,
  SessionUsageInput,
} from "@/app/agent-sessions/service/records";
import { buildAgentSessionStatusCounts } from "@/app/agent-sessions/service/status-counts";
import { readPriorUsageFigures } from "@/app/agent-sessions/service/usage-comparison";

const organizations = createCommittedTestOrganizationTracker();

const STARTED_AT = new Date("2026-09-30T09:00:00.000Z");
const CANONICAL_ACTIVITY = "2026-10-01T09:00:00.000Z";
const COPY_ACTIVITY = "2026-11-02T12:00:00.000Z";
const SOLO_ACTIVITY = "2026-11-02T06:00:00.000Z";
const WINDOW = {
  startDate: "2026-11-02T00:00:00.000Z",
  endDate: "2026-11-02T23:59:59.999Z",
};
const SESSIONS_IN_WINDOW = 2;

type World = {
  organizationId: string;
  canonical: string;
  copy: string;
  solo: string;
};

let world: World;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12817 a merged row's last activity is the latest across its copies",
  () => {
    beforeAll(async () => {
      world = await seedWorld();
    });

    afterAll(() => organizations.cleanup());

    it("lists the merged row in a window only its other copy was active in, showing that copy's activity", async () => {
      const list = await agentSessionsService.findSessions(
        listInput({ ...WINDOW })
      );

      expect(list.total).toBe(SESSIONS_IN_WINDOW);
      expect(
        list.items.map((item) => ({
          id: item.id,
          lastActivityAt: item.lastActivityAt.toISOString(),
        }))
      ).toEqual([
        { id: world.canonical, lastActivityAt: COPY_ACTIVITY },
        { id: world.solo, lastActivityAt: SOLO_ACTIVITY },
      ]);
    });

    it("sorts the merged row by its other copy's activity under the default last-activity order", async () => {
      const list = await agentSessionsService.findSessions(listInput({}));

      expect(list.items.map((item) => item.id)).toEqual([
        world.canonical,
        world.solo,
      ]);
    });

    it("counts the same window in the summary, its facets, the status counts and the prior period", async () => {
      const usage = usageInput({ ...WINDOW });
      const summary = await agentSessionsService.getUsageSummary(usage);
      const statusCounts = await buildAgentSessionStatusCounts(usage);
      const prior = await readPriorUsageFigures({
        input: usageInput({}),
        priorWindow: WINDOW,
      });

      expect(summary.totalSessions).toBe(SESSIONS_IN_WINDOW);
      expect(
        summary.byHarness.reduce((sum, row) => sum + row.sessionCount, 0)
      ).toBe(SESSIONS_IN_WINDOW);
      expect(statusCounts.total).toBe(SESSIONS_IN_WINDOW);
      expect(prior.totalSessions).toBe(SESSIONS_IN_WINDOW);
    });

    it("opens the merged row's detail with the last activity the list row shows", async () => {
      const detail = await agentSessionsService.findSessionDetail({
        organizationId: world.organizationId,
        id: world.canonical,
      });

      expect(detail?.lastActivityAt.toISOString()).toBe(COPY_ACTIVITY);
    });

    it("orders and cuts the by-id read (the component Sessions tab) by the merged activity", async () => {
      const rows = await listSessionsByArtifactIds(
        world.organizationId,
        [world.solo, world.canonical],
        1
      );

      expect(rows.map((row) => row.id)).toEqual([world.canonical]);
      expect(rows[0]?.lastActivityAt.toISOString()).toBe(COPY_ACTIVITY);
    });
  }
);

function listInput(
  filters: Partial<SessionListInput["filters"]>
): SessionListInput {
  return {
    organizationId: world.organizationId,
    filters: { quality: "all", ...filters },
  };
}

function usageInput(
  filters: Partial<SessionUsageInput["filters"]>
): SessionUsageInput {
  return {
    organizationId: world.organizationId,
    filters: { quality: "all", ...filters },
  };
}

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const [lower, higher] = (
    await Promise.all(
      ["a", "b"].map((label) =>
        withDb((db) =>
          db.computeTarget.create({
            data: {
              organizationId,
              userId: owner.id,
              machineName: `iss12817-activity-${label}-${v7()}`,
              platform: "darwin",
            },
            select: { id: true },
          })
        )
      )
    )
  )
    .map((target) => target.id)
    .sort();
  if (!(lower && higher)) {
    throw new Error("seedWorld created no compute targets");
  }
  const externalId = `iss12817-activity-${v7()}`;
  const canonical = await seedSession(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: externalId,
    lastActivityAt: CANONICAL_ACTIVITY,
  });
  const copy = await seedSession(organizationId, owner.id, {
    computeTargetId: higher,
    externalSessionId: externalId,
    lastActivityAt: COPY_ACTIVITY,
  });
  const solo = await seedSession(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: `${externalId}-solo`,
    lastActivityAt: SOLO_ACTIVITY,
  });
  return { organizationId, canonical, copy, solo };
}

async function seedSession(
  organizationId: string,
  ownerId: string,
  params: {
    computeTargetId: string;
    externalSessionId: string;
    lastActivityAt: string;
  }
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Session,
        name: `iss12817-${params.externalSessionId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: ownerId,
        assigneeId: ownerId,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId,
        artifactId: artifact.id,
        computeTargetId: params.computeTargetId,
        externalSessionId: params.externalSessionId,
        harness: Harness.Claude,
        sessionStartedAt: STARTED_AT,
        sessionUpdatedAt: STARTED_AT,
        lastActivityAt: new Date(params.lastActivityAt),
        estimatedCost: new Prisma.Decimal(1),
        inputTokens: BigInt(100),
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
}
