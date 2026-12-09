import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  type SessionSpec,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { resolveDisplayDurationMs } from "@/app/agent-sessions/service/session-display-sort";
import { sessionDurationMsSql } from "@/app/agent-sessions/service/session-list-field-sql";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();

describeIfDb("compiled Sessions Duration key", () => {
  it("keys Duration as resolveDisplayDurationMs does, empty for an ended session with no end and for a non-positive span", async () => {
    const seeded = await seedSessionWorld();
    const now = new Date(NOW);
    const start = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR_MS);
    const specs: SessionSpec[] = [
      {
        status: SESSION_STATUS.ACTIVE,
        startedAt: start(5),
        lastActivityAt: start(1),
      },
      {
        status: SESSION_STATUS.ACTIVE,
        startedAt: start(6),
        endedAt: start(5),
        lastActivityAt: start(5),
      },
      {
        status: SESSION_STATUS.INACTIVE,
        startedAt: start(7),
        endedAt: start(6),
        lastActivityAt: start(6),
      },
      {
        status: SESSION_STATUS.ERROR,
        startedAt: start(8),
        endedAt: start(4),
        lastActivityAt: start(4),
      },
      {
        status: SESSION_STATUS.INACTIVE,
        startedAt: start(9),
        lastActivityAt: start(9),
      },
      {
        status: SESSION_STATUS.ERROR,
        startedAt: start(10),
        lastActivityAt: start(10),
      },
      { status: "waiting", startedAt: start(11), lastActivityAt: start(11) },
      {
        status: SESSION_STATUS.INACTIVE,
        startedAt: start(3),
        endedAt: start(4),
        lastActivityAt: start(3),
      },
      {
        status: SESSION_STATUS.ACTIVE,
        startedAt: new Date(NOW + HOUR_MS),
        lastActivityAt: now,
      },
    ];
    const ids = await seedSessions(seeded, specs);
    const rows = await withDb((db) =>
      db.$queryRaw<{ id: string; ms: number | null }[]>(Prisma.sql`
        SELECT sd.artifact_id AS id, ${sessionDurationMsSql(now)} AS ms
        FROM session_detail sd JOIN artifacts a ON a.id = sd.artifact_id
        WHERE sd.artifact_id = ANY(${ids}::uuid[])
      `)
    );
    const actual = new Map(rows.map((row) => [row.id, row.ms]));
    const expected = specs.map((spec) => {
      return resolveDisplayDurationMs(
        {
          sessionStartedAt: spec.startedAt,
          sessionEndedAt: spec.endedAt ?? null,
          lastActivityAt: spec.lastActivityAt,
          artifact: { status: spec.status ?? null },
        },
        NOW
      );
    });

    expect(ids.map((id) => actual.get(id))).toEqual(expected);
    expect(expected.slice(4, 6)).toEqual([null, null]);
    expect(expected[0]).toBe(5 * HOUR_MS);
  });
});
