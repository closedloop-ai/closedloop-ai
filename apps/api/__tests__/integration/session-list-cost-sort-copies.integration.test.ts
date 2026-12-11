import { randomUUID } from "node:crypto";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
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
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import { readSessionListKeyset } from "@/app/agent-sessions/service/session-list-compiled-read";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const STARTED_AT = new Date("2026-11-10T09:00:00.000Z");
const EVENT_AT = new Date("2026-11-10T09:30:00.000Z");
const PAGE_SIZE = 2;
const MAX_PAGES = 10;
const LOWER_COPY_EVENT_IDS = ["e1", "e2", "e3", "e4", "e5"] as const;
const LOWER_COPY_EVENT_COST = 10.5;
const HIGHER_COPY_REPEAT_COST = 99;
const HIGHER_COPY_OWN_EVENT_ID = "e6";
const HIGHER_COPY_OWN_EVENT_COST = 7.25;
const SELF_DUP_EVENT_IDS = ["s1", "s2"] as const;
const SELF_DUP_EVENT_COST = 4;

const COPIED_KEYS = [
  "merged-copy-lower",
  "merged-copy-higher",
  "self-dup-copy",
];

const EXPECTED_COPY_GROUPS = {
  "merged-copy-higher": "merged",
  "merged-copy-lower": "merged",
  "self-dup-copy": "self-dup",
};

function costSort(direction: ListSortDirection): ListQueryExpression {
  return {
    version: LIST_QUERY_EXPRESSION_VERSION,
    sorts: [{ field: SessionListField.Cost, direction }],
  };
}

describeIfDb("Sessions Cost sort with merged copies (ISS-13467 DT-20)", () => {
  it("orders by stored cost plus copies' usage, descending, across keyset pages", async () => {
    const seeded = await seedMergedSessions();
    expect(seeded.copyGroups).toEqual(EXPECTED_COPY_GROUPS);

    const pages = await walk(seeded.world, costSort(ListSortDirection.Desc));

    expect(pages.map((ids) => keysOf(seeded.ids, ids))).toEqual([
      ["plain-high", "merged"],
      ["plain-mid", "self-dup"],
      ["plain-low"],
    ]);
  });

  it("orders by stored cost plus copies' usage, ascending, across keyset pages", async () => {
    const seeded = await seedMergedSessions();
    expect(seeded.copyGroups).toEqual(EXPECTED_COPY_GROUPS);

    const pages = await walk(seeded.world, costSort(ListSortDirection.Asc));

    expect(pages.map((ids) => keysOf(seeded.ids, ids))).toEqual([
      ["plain-low", "self-dup"],
      ["plain-mid", "merged"],
      ["plain-high"],
    ]);
  });
});

type Seeded = {
  world: SessionWorld;
  ids: Map<string, string>;
  copyGroups: Record<string, string | null | undefined>;
};

async function seedMergedSessions(): Promise<Seeded> {
  const world = await seedSessionWorld();
  const owner = world.ownerIds[0];
  const extraTargets = await Promise.all(
    [0, 1].map(() =>
      createComputeTarget(
        world.organizationId,
        owner,
        `iss13467-${randomUUID()}`
      )
    )
  );
  const [canonicalTarget, lowerTarget, higherTarget] = [
    world.computeTargetId,
    ...extraTargets,
  ].sort();
  const mergedExternal = `iss13467-merged-${randomUUID()}`;
  const selfDupExternal = `iss13467-selfdup-${randomUUID()}`;
  const ended = (
    cost: number | null,
    spec: Partial<SessionSpec> = {}
  ): Omit<SessionSpec, "id"> => ({
    startedAt: STARTED_AT,
    endedAt: new Date(STARTED_AT.getTime() + HOUR_MS),
    lastActivityAt: new Date(STARTED_AT.getTime() + HOUR_MS),
    createdById: owner,
    cost,
    ...spec,
  });
  const ids = await seedKeyedSessions(world, {
    merged: ended(1.59, {
      computeTargetId: canonicalTarget,
      externalSessionId: mergedExternal,
    }),
    "merged-copy-lower": ended(null, {
      computeTargetId: lowerTarget,
      externalSessionId: mergedExternal,
    }),
    "merged-copy-higher": ended(null, {
      computeTargetId: higherTarget,
      externalSessionId: mergedExternal,
    }),
    "self-dup": ended(30, {
      computeTargetId: canonicalTarget,
      externalSessionId: selfDupExternal,
    }),
    "self-dup-copy": ended(null, {
      computeTargetId: lowerTarget,
      externalSessionId: selfDupExternal,
    }),
    "plain-high": ended(70),
    "plain-mid": ended(61),
    "plain-low": ended(5),
  });
  const id = (key: string) => {
    const value = ids.get(key);
    if (value === undefined) {
      throw new Error(`unseeded key ${key}`);
    }
    return value;
  };
  await insertEvents(
    id("merged-copy-lower"),
    LOWER_COPY_EVENT_IDS.map((eventId) => [eventId, LOWER_COPY_EVENT_COST])
  );
  await insertEvents(id("merged-copy-higher"), [
    ...LOWER_COPY_EVENT_IDS.map(
      (eventId) => [eventId, HIGHER_COPY_REPEAT_COST] as const
    ),
    [HIGHER_COPY_OWN_EVENT_ID, HIGHER_COPY_OWN_EVENT_COST],
  ]);
  await insertEvents(
    id("self-dup"),
    SELF_DUP_EVENT_IDS.map((eventId) => [eventId, SELF_DUP_EVENT_COST])
  );
  await insertEvents(
    id("self-dup-copy"),
    SELF_DUP_EVENT_IDS.map((eventId) => [eventId, SELF_DUP_EVENT_COST])
  );

  const copies = await withDb((db) =>
    db.sessionDetail.findMany({
      where: { artifactId: { in: COPIED_KEYS.map(id) } },
      select: { artifactId: true, canonicalCopyId: true },
    })
  );
  const copyGroups = Object.fromEntries(
    copies.map((row) => [
      keysOf(ids, [row.artifactId])[0],
      row.canonicalCopyId ? keysOf(ids, [row.canonicalCopyId])[0] : null,
    ])
  );
  return { world, ids, copyGroups };
}

async function insertEvents(
  sessionId: string,
  events: readonly (readonly [string, number])[]
): Promise<void> {
  await withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map(([externalEventId, estimatedCost]) => ({
        agentSessionId: sessionId,
        externalEventId,
        model: "claude-sonnet",
        estimatedCost,
        eventCreatedAt: EVENT_AT,
      })),
    })
  );
}

async function walk(
  world: SessionWorld,
  listQuery: ListQueryExpression
): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: PAGE_SIZE,
        listQuery,
        ...(cursor === undefined ? {} : { cursor }),
      },
      { organizationId: world.organizationId }
    );
    if (!read.ok) {
      throw new Error(`refused: ${read.refused.code}`);
    }
    pages.push(read.body.items.map((item) => item.id));
    cursor = read.body.nextCursor;
    if (cursor === undefined) {
      return pages;
    }
  }
  throw new Error(`walk did not end within ${MAX_PAGES} pages`);
}
