import type { SessionCostBucketId } from "@repo/api/src/agent-session-filters";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  keysOf,
  type SessionSpec,
  type SessionWorld,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { AgentSessionListQuery } from "@/app/agent-sessions/validators";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const SECOND_MS = 1000;
const TIMEOUT_MS = 20_000;
const UNDER_1: SessionCostBucketId = "under_1";
const FROM_50: SessionCostBucketId = "from_50";

describeIfDb("compiled Sessions list: idle count (FEA-3284/FEA-3345)", () => {
  const WINDOW_START = at(-10 * HOUR_MS).toISOString();

  async function seedIdlePopulation() {
    const world = await seedSessionWorld();
    const session = (
      hoursAgo: number,
      turns: number | null
    ): Omit<SessionSpec, "id"> => ({
      startedAt: at(-hoursAgo * HOUR_MS),
      lastActivityAt: at(-hoursAgo * HOUR_MS),
      turns,
    });
    const specs: Record<string, Omit<SessionSpec, "id">> = {
      "idle-out": session(20, 0),
      "substantive-out": session(20, 3),
    };
    for (let index = 0; index < 7; index += 1) {
      specs[`substantive-${index}`] = session(index + 1, 3);
    }
    for (let index = 0; index < 3; index += 1) {
      specs[`idle-${index}`] = session(index + 1, index === 0 ? null : 0);
    }
    await seedKeyedSessions(world, specs);
    return world;
  }

  it(
    "returns idleCount from a scoped idle count, and the list count is the substantive count",
    async () => {
      const world = await seedIdlePopulation();

      const result = await readPage(world, {
        quality: "substantive",
        startDate: WINDOW_START,
      });

      expect({ total: result.total, idleCount: result.idleCount }).toEqual({
        total: 7,
        idleCount: 3,
      });
    },
    TIMEOUT_MS
  );

  it(
    "reports idleCount 0 and hides nothing when already showing all, or by default (FEA-3345 fail-open)",
    async () => {
      const world = await seedIdlePopulation();

      for (const filters of [
        { quality: "all" },
        {},
      ] satisfies AgentSessionListQuery[]) {
        const result = await readPage(world, filters);
        expect(
          { total: result.total, idleCount: result.idleCount },
          JSON.stringify(filters)
        ).toEqual({ total: 12, idleCount: 0 });
      }
    },
    TIMEOUT_MS
  );
});

describeIfDb(
  "compiled Sessions list: cost bucket on the list and the cards",
  () => {
    async function seedStraddlingPopulation() {
      const world = await seedSessionWorld();
      const session = (cost: number): Omit<SessionSpec, "id"> => ({
        startedAt: at(-HOUR_MS),
        lastActivityAt: at(-HOUR_MS),
        cost,
      });
      const ids = await seedKeyedSessions(world, {
        "row-cheap": session(0.42),
        "row-boundary": session(1),
        "row-expensive": session(90),
      });
      return { world, ids };
    }

    async function readBucket(
      world: SessionWorld,
      ids: ReadonlyMap<string, string>,
      bucket: SessionCostBucketId
    ) {
      const filters = { costBuckets: [bucket], quality: "all" as const };
      const page = await readPage(world, filters);
      const summary = await agentSessionsService.getUsageSummary({
        organizationId: world.organizationId,
        filters,
      });
      return {
        listKeys: keysOf(
          ids,
          page.items.map((item) => item.id)
        ).sort(),
        listTotal: page.total,
        summaryTotal: summary.totalSessions,
      };
    }

    it(
      "keeps the FEA-4293 inclusive boundary on both surfaces",
      async () => {
        const { world, ids } = await seedStraddlingPopulation();

        expect(await readBucket(world, ids, UNDER_1)).toEqual({
          listKeys: ["row-boundary", "row-cheap"],
          listTotal: 2,
          summaryTotal: 2,
        });
      },
      TIMEOUT_MS
    );

    it(
      "agrees on a bucket only the far row matches, rather than falling back to the population",
      async () => {
        const { world, ids } = await seedStraddlingPopulation();

        expect(await readBucket(world, ids, FROM_50)).toEqual({
          listKeys: ["row-expensive"],
          listTotal: 1,
          summaryTotal: 1,
        });
      },
      TIMEOUT_MS
    );
  }
);

describeIfDb("compiled Sessions list: Status facet population", () => {
  type StatusRow = {
    status: string;
    endedAtOffsetSeconds: number | null;
    lastActivityAtOffsetSeconds: number;
    endsWithError: boolean | null;
  };
  const IN_ORG_ROWS: Record<string, StatusRow> = {
    "in-org-inactive": {
      status: SESSION_STATUS.INACTIVE,
      endedAtOffsetSeconds: -60,
      lastActivityAtOffsetSeconds: -120,
      endsWithError: false,
    },
    "in-org-error": {
      status: SESSION_STATUS.ERROR,
      endedAtOffsetSeconds: -60,
      lastActivityAtOffsetSeconds: -120,
      endsWithError: true,
    },
    "in-org-active": {
      status: SESSION_STATUS.ACTIVE,
      endedAtOffsetSeconds: null,
      lastActivityAtOffsetSeconds: -30,
      endsWithError: null,
    },
    "in-org-reconciled-inactive": {
      status: SESSION_STATUS.ACTIVE,
      endedAtOffsetSeconds: -30,
      lastActivityAtOffsetSeconds: -60,
      endsWithError: false,
    },
    "in-org-reconciled-error": {
      status: SESSION_STATUS.ACTIVE,
      endedAtOffsetSeconds: -30,
      lastActivityAtOffsetSeconds: -60,
      endsWithError: true,
    },
    "in-org-resumed-active": {
      status: SESSION_STATUS.ACTIVE,
      endedAtOffsetSeconds: -120,
      lastActivityAtOffsetSeconds: -30,
      endsWithError: null,
    },
  };
  const OTHER_ORG_ROWS: Record<string, StatusRow> = {
    "other-org-inactive": {
      status: SESSION_STATUS.INACTIVE,
      endedAtOffsetSeconds: -60,
      lastActivityAtOffsetSeconds: -120,
      endsWithError: false,
    },
  };

  async function seedStatusRows(
    world: SessionWorld,
    rows: Record<string, StatusRow>
  ): Promise<Map<string, string>> {
    const specs = Object.fromEntries(
      Object.entries(rows).map(([key, row]) => [
        key,
        {
          status: row.status,
          startedAt: at(-600 * SECOND_MS),
          endedAt:
            row.endedAtOffsetSeconds === null
              ? null
              : at(row.endedAtOffsetSeconds * SECOND_MS),
          lastActivityAt: at(row.lastActivityAtOffsetSeconds * SECOND_MS),
        },
      ])
    );
    const ids = await seedKeyedSessions(world, specs);
    for (const [key, row] of Object.entries(rows)) {
      await withDb((db) =>
        db.sessionDetail.update({
          where: { artifactId: ids.get(key) },
          data: { endsWithError: row.endsWithError },
          select: { artifactId: true },
        })
      );
    }
    return ids;
  }

  let seeded:
    | Promise<{ world: SessionWorld; ids: Map<string, string> }>
    | undefined;
  const population = () => {
    seeded ??= (async () => {
      const world = await seedSessionWorld();
      const ids = await seedStatusRows(world, IN_ORG_ROWS);
      const otherWorld = await seedSessionWorld();
      const otherIds = await seedStatusRows(otherWorld, OTHER_ORG_ROWS);
      return { world, ids: new Map([...ids, ...otherIds]) };
    })();
    return seeded;
  };

  async function readStatus(status: string) {
    const { world, ids } = await population();
    const page = await readPage(world, { status, quality: "all" });
    return {
      keys: keysOf(
        ids,
        page.items.map((item) => item.id)
      ).sort(),
      total: page.total,
    };
  }

  it(
    "never crosses the org boundary",
    async () => {
      expect(await readStatus(SESSION_STATUS.INACTIVE)).toEqual({
        keys: ["in-org-inactive"],
        total: 1,
      });
    },
    TIMEOUT_MS
  );

  it(
    "does not over-fold — a non-Inactive status reaches only its own rows",
    async () => {
      expect(await readStatus(SESSION_STATUS.ERROR)).toEqual({
        keys: ["in-org-error"],
        total: 1,
      });
    },
    TIMEOUT_MS
  );

  it(
    "returns every row STORING active, rows carrying an end included (ISS-10629)",
    async () => {
      expect(await readStatus(SESSION_STATUS.ACTIVE)).toEqual({
        keys: [
          "in-org-active",
          "in-org-reconciled-error",
          "in-org-reconciled-inactive",
          "in-org-resumed-active",
        ],
        total: 4,
      });
    },
    TIMEOUT_MS
  );
});

function at(offsetMs: number): Date {
  return new Date(NOW + offsetMs);
}

async function readPage(world: SessionWorld, filters: AgentSessionListQuery) {
  return await agentSessionsService.findSessions({
    organizationId: world.organizationId,
    filters,
  });
}
