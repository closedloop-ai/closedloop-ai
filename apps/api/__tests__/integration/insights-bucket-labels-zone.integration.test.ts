import { InsightsScope } from "@repo/api/src/types/insights";
import { withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  hasDatabase,
  seedScope,
  seedSession,
} from "@/__tests__/support/insights/heatmap-round-trip-basis.test-helpers";
import { fetchActivityHeatmap } from "@/app/insights/lib/activity-heatmap";
import { fetchEventVolume } from "@/app/insights/service/event-queries";
import { sessionScopeSql } from "@/app/insights/service/scope";
import { autoRollbackTransaction } from "../utils/db-helpers";

const TREND_START = new Date("2026-03-01T00:00:00.000Z");
const TREND_END = new Date("2026-06-30T23:59:59.999Z");
const ZONES = ["America/New_York", "Asia/Kolkata", "Pacific/Chatham"];
const INSTANTS = [
  "2026-03-08T06:59:59.000Z",
  "2026-03-08T07:00:00.000Z",
  "2026-06-10T18:30:00.000Z",
  "2026-06-10T18:44:59.999Z",
];
const SHARED_ROUND_TRIP = "2026-06-10T18:30:00.000Z";
const ROUND_TRIPS = [INSTANTS[0], SHARED_ROUND_TRIP, SHARED_ROUND_TRIP];
const INFINITE_TIMESTAMPS = ["infinity", "-infinity"];

type Cell = { day: string; hour: number; human: number; agent: number };

describe.skipIf(!hasDatabase)(
  "insights bucket labels by zone (ISS-13153)",
  () => {
    it.each(ZONES)(
      "heatmap cells match per-instant labels in %s",
      async (zone) => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedOne(scope);
          await seedOne(await seedScope());

          const { cells } = await fetchActivityHeatmap(
            sessionScopeSql({
              organizationId: scope.organizationId,
              userId: scope.userId,
              scope: InsightsScope.Org,
            }),
            zone,
            TREND_START,
            TREND_END
          );

          expect(cells).toEqual(expectedCells(zone));
        });
      }
    );

    it("heatmap emits infinity and -infinity as one cell", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          messages: INFINITE_TIMESTAMPS.map((timestamp) => ({
            role: "human",
            timestamp,
          })),
          roundTrips: 0,
        });

        const { cells } = await fetchActivityHeatmap(
          sessionScopeSql({
            organizationId: scope.organizationId,
            userId: scope.userId,
            scope: InsightsScope.Org,
          }),
          ZONES[0],
          TREND_START,
          TREND_END
        );

        expect(cells).toEqual([{ day: null, hour: 0, human: 2, agent: 0 }]);
      });
    });

    it.each(ZONES)(
      "event volume counts match per-instant days in %s",
      async (zone) => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedOne(scope);
          await seedOne(await seedScope());

          const { points } = await fetchEventVolume(
            {
              organizationId: scope.organizationId,
              userId: scope.userId,
              scope: InsightsScope.Org,
            },
            TREND_START,
            TREND_END,
            zone
          );

          const counted = Object.fromEntries(
            points
              .filter((point) => (point.values.events ?? 0) > 0)
              .map((point) => [point.date, point.values.events])
          );
          expect(counted).toEqual(expectedDayCounts(zone));
        });
      }
    );
  }
);

async function seedOne(scope: Awaited<ReturnType<typeof seedScope>>) {
  const sessionId = await seedSession({
    ...scope,
    messages: [],
    roundTrips: 0,
    humanTurnTimestamps: INSTANTS,
  });
  await withDb(async (db) => {
    await db.agentSessionTokenEvent.createMany({
      data: ROUND_TRIPS.map((instant, n) => ({
        agentSessionId: sessionId,
        externalEventId: `token-${n}`,
        model: "claude-opus-4",
        eventCreatedAt: new Date(instant),
      })),
    });
    await db.agentSessionEvent.createMany({
      data: INSTANTS.map((instant, n) => ({
        agentSessionId: sessionId,
        externalEventId: `event-${n}`,
        eventType: "tool_use",
        eventCreatedAt: new Date(instant),
      })),
    });
  });
}

function localLabel(
  instant: string,
  zone: string
): Omit<Cell, "human" | "agent"> {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(instant))
      .map((part) => [part.type, part.value])
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
  };
}

function expectedCells(zone: string): Cell[] {
  const byKey = new Map<string, Cell>();
  const bump = (instant: string, field: "human" | "agent") => {
    const label = localLabel(instant, zone);
    const key = `${label.day}/${label.hour}`;
    const cell = byKey.get(key) ?? { ...label, human: 0, agent: 0 };
    cell[field] += 1;
    byKey.set(key, cell);
  };
  for (const instant of INSTANTS) {
    bump(instant, "human");
  }
  for (const instant of ROUND_TRIPS) {
    bump(instant, "agent");
  }
  return [...byKey.values()].sort((left, right) =>
    left.day === right.day
      ? left.hour - right.hour
      : left.day.localeCompare(right.day)
  );
}

function expectedDayCounts(zone: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const instant of INSTANTS) {
    const { day } = localLabel(instant, zone);
    counts[day] = (counts[day] ?? 0) + 1;
  }
  return counts;
}
