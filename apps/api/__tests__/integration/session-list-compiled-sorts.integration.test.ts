import type { SessionCostBucketId } from "@repo/api/src/agent-session-filters";
import { Priority } from "@repo/api/src/types/common";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  endedSessionSpec,
  HOUR_MS,
  keysOf,
  readSessionKeys as readKeys,
  type SessionSpec,
  type SessionWorld,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { createTestUser } from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const START = new Date("2026-05-20T17:00:00.000Z");
const SECOND_MS = 1000;
const MINUTE_MS = 60_000;
const UNDER_1: SessionCostBucketId = "under_1";
const TIMEOUT_MS = 20_000;

describeIfDb("compiled Sessions list: Duration and Owner sorts", () => {
  it(
    "orders duration ASC by the DISPLAYED span (FEA-4297)",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        "d-37m48s": ended(2268 * SECOND_MS),
        "d-1s": ended(SECOND_MS),
        "d-4s": ended(4 * SECOND_MS),
      });

      expect(
        await readKeys(world, ids, { sortBy: "duration", sortDir: "asc" })
      ).toEqual(["d-1s", "d-4s", "d-37m48s"]);
    },
    TIMEOUT_MS
  );

  it(
    "ISS-5131: keeps a BLANK-Duration row with the blanks, last in both directions",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        "d-blank": ended(null),
        "d-max": ended(2268 * SECOND_MS),
        "d-mid": ended(4 * SECOND_MS),
      });

      expect(
        await readKeys(world, ids, { sortBy: "duration", sortDir: "desc" })
      ).toEqual(["d-max", "d-mid", "d-blank"]);
      expect(
        await readKeys(world, ids, { sortBy: "duration", sortDir: "asc" })
      ).toEqual(["d-mid", "d-max", "d-blank"]);
    },
    TIMEOUT_MS
  );

  it(
    "orders duration by the session's own span, NOT the collector wallClock",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        "d-min": ended(HOUR_MS, { wallClock: "9h" }),
        "d-max": ended(4 * HOUR_MS + 54 * MINUTE_MS, { wallClock: "1h" }),
        "d-mid": ended(2 * HOUR_MS, { wallClock: "5h" }),
      });

      expect(
        await readKeys(world, ids, { sortBy: "duration", sortDir: "asc" })
      ).toEqual(["d-min", "d-mid", "d-max"]);
      expect(
        await readKeys(world, ids, { sortBy: "duration", sortDir: "desc" })
      ).toEqual(["d-max", "d-mid", "d-min"]);
    },
    TIMEOUT_MS
  );

  it(
    "paginates deterministically under tied durations via the unique tiebreaker (FEA-4329)",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        aaa: ended(5 * SECOND_MS),
        bbb: ended(5 * SECOND_MS),
      });
      const page = (offset: number) =>
        readKeys(world, ids, {
          sortBy: "duration",
          sortDir: "asc",
          limit: 1,
          offset,
        });

      expect([await page(0), await page(1)]).toEqual([["bbb"], ["aaa"]]);
    },
    TIMEOUT_MS
  );

  it(
    "orders owner ASC by the DISPLAYED name even when it disagrees with email order (FEA-4300)",
    async () => {
      const world = await seedSessionWorld();
      const zed = await createOwner(world, "Zed", "Young", "aaa");
      const ada = await createOwner(world, "Ada", "Lovelace", "zzz");
      const ids = await seedKeyedSessions(world, {
        "row-zed": ended(SECOND_MS, { assigneeId: zed.id }),
        "row-ada": ended(SECOND_MS, { assigneeId: ada.id }),
      });

      expect(
        await readKeys(world, ids, { sortBy: "user", sortDir: "asc" })
      ).toEqual(["row-ada", "row-zed"]);
    },
    TIMEOUT_MS
  );

  it(
    "orders owner names case-insensitively (FEA-4300)",
    async () => {
      const world = await seedSessionWorld();
      const lower = await createOwner(world, "bob", "smith", "b");
      const upper = await createOwner(world, "Alice", "Ng", "a");
      const aaron = await createOwner(world, "aaron", "zeta", "z");
      const ids = await seedKeyedSessions(world, {
        "row-lower": ended(SECOND_MS, { assigneeId: lower.id }),
        "row-upper": ended(SECOND_MS, { assigneeId: upper.id }),
        "row-aaron": ended(SECOND_MS, { assigneeId: aaron.id }),
      });

      expect(
        await readKeys(world, ids, { sortBy: "user", sortDir: "asc" })
      ).toEqual(["row-aaron", "row-upper", "row-lower"]);
    },
    TIMEOUT_MS
  );

  it(
    "places owner-less sessions LAST on DESC (FEA-4330)",
    async () => {
      const world = await seedSessionWorld();
      const zed = await createOwner(world, "Zed", "Young", "z");
      const ids = await seedKeyedSessions(world, {
        "row-named": ended(SECOND_MS, { assigneeId: zed.id }),
        "row-none": ended(SECOND_MS),
      });

      expect(
        await readKeys(world, ids, { sortBy: "user", sortDir: "desc" })
      ).toEqual(["row-named", "row-none"]);
    },
    TIMEOUT_MS
  );
});

describeIfDb(
  "compiled Sessions list: cost-bucket filter composed with a sort",
  () => {
    const UPDATED = (minute: number) =>
      new Date(START.getTime() + minute * MINUTE_MS);

    it(
      "orders the cost-bucket survivors by the DISPLAYED Owner name, not recency (thread #1/#4)",
      async () => {
        const world = await seedSessionWorld();
        const zed = await createOwner(world, "Zed", "Young", "z");
        const ada = await createOwner(world, "Ada", "Lovelace", "a");
        const bob = await createOwner(world, "Bob", "Ng", "b");
        const ids = await seedKeyedSessions(world, {
          "row-zed": ended(SECOND_MS, {
            cost: 0.5,
            assigneeId: zed.id,
            lastActivityAt: UPDATED(9),
          }),
          "row-ada": ended(SECOND_MS, {
            cost: 0.4,
            assigneeId: ada.id,
            lastActivityAt: UPDATED(1),
          }),
          "row-expensive": ended(SECOND_MS, {
            cost: 90,
            assigneeId: bob.id,
            lastActivityAt: UPDATED(5),
          }),
        });
        const page = await agentSessionsService.findSessions({
          organizationId: world.organizationId,
          filters: {
            costBuckets: [UNDER_1],
            sortBy: "user",
            sortDir: "asc",
            quality: "all",
          },
        });

        expect({
          total: page.total,
          keys: keysOf(
            ids,
            page.items.map((item) => item.id)
          ),
        }).toEqual({ total: 2, keys: ["row-ada", "row-zed"] });
      },
      TIMEOUT_MS
    );
  }
);

describeIfDb("compiled Sessions list: per-field order and blanks", () => {
  it(
    "orders Autonomy numerically with nulls last in both directions",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        a: ended(SECOND_MS, { autonomy: 9 }),
        b: ended(SECOND_MS, { autonomy: null }),
        c: ended(SECOND_MS, { autonomy: 100 }),
      });
      const chain = (dir: "asc" | "desc") =>
        readKeys(world, ids, {
          sorts: [
            { column: "status", dir: "asc" },
            { column: "autonomy", dir },
          ],
        });

      expect(await chain("asc")).toEqual(["a", "c", "b"]);
      expect(await chain("desc")).toEqual(["c", "a", "b"]);
    },
    TIMEOUT_MS
  );

  it(
    "floats an UNPRICED session last in both directions (ISS-7176)",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        a: ended(SECOND_MS, { cost: null }),
        b: ended(SECOND_MS, { cost: 5 }),
      });

      for (const dir of ["asc", "desc"] as const) {
        expect(
          await readKeys(world, ids, { sorts: [{ column: "cost", dir }] }),
          dir
        ).toEqual(["b", "a"]);
      }
    },
    TIMEOUT_MS
  );

  it(
    "orders Priority Urgent first ascending with unset last in both directions (ISS-10332, PLN-2230 D7)",
    async () => {
      const world = await seedSessionWorld();
      const ids = await seedKeyedSessions(world, {
        a: ended(SECOND_MS, { priority: Priority.Low }),
        b: ended(SECOND_MS, { priority: null }),
        c: ended(SECOND_MS, { priority: Priority.Urgent }),
        d: ended(SECOND_MS, { priority: Priority.High }),
        e: ended(SECOND_MS, { priority: Priority.Medium }),
      });
      const chain = (dir: "asc" | "desc") =>
        readKeys(world, ids, {
          sorts: [
            { column: "duration", dir: "asc" },
            { column: "priority", dir },
          ],
        });

      expect(await chain("asc")).toEqual(["c", "d", "e", "a", "b"]);
      expect(await chain("desc")).toEqual(["a", "e", "d", "c", "b"]);
    },
    TIMEOUT_MS
  );
});

function ended(
  durationMs: number | null,
  spec: Partial<SessionSpec> = {}
): Omit<SessionSpec, "id"> {
  return endedSessionSpec(START, durationMs, spec);
}

function createOwner(
  world: SessionWorld,
  firstName: string | null,
  lastName: string | null,
  emailLocalPart: string
) {
  return createTestUser(world.organizationId, {
    firstName,
    lastName,
    email: `${emailLocalPart}-${world.organizationId}@example.com`,
  });
}
