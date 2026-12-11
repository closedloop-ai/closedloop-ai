import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOUR_MS,
  keysOf,
  type SessionWorld,
  seedKeyedSessions,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import {
  readSessionListKeyset,
  readSessionListOffsetPage,
} from "@/app/agent-sessions/service/session-list-compiled-read";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const MINUTE_MS = 60_000;
const CLOCK_STEP_MS = 15 * MINUTE_MS;
const MAX_PAGES = 20;

type Page = { ids: string[]; total?: number; nextCursor?: string };

describeIfDb("Sessions keyset walk boundaries", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("walks running rows by duration across three loads with the clock advanced between them (ISS-12369 AC1)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const world = await seedSessionWorld();
    const [running60, ended58, running50, ended45, running40, ended35] =
      await seedSessions(world, [
        running(60),
        ended(4 * HOUR_MS, 58),
        running(50),
        ended(5 * HOUR_MS, 45),
        running(40),
        ended(6 * HOUR_MS, 35),
      ]);
    const byDuration: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      sorts: [
        { field: SessionListField.Duration, direction: ListSortDirection.Desc },
      ],
    };

    const first = await readPage(world, byDuration, 2);
    vi.setSystemTime(NOW + CLOCK_STEP_MS);
    const second = await readPage(world, byDuration, 2, first.nextCursor);
    vi.setSystemTime(NOW + 2 * CLOCK_STEP_MS);
    const third = await readPage(world, byDuration, 2, second.nextCursor);

    expect([first, second, third]).toEqual([
      { ids: [running60, ended58], total: 6, nextCursor: expect.any(String) },
      {
        ids: [running50, ended45],
        total: undefined,
        nextCursor: expect.any(String),
      },
      { ids: [running40, ended35], total: undefined, nextCursor: undefined },
    ]);
  });

  it("walks a two-rule sort whose primary key ties in the offset arm's order, every row once", async () => {
    const world = await seedSessionWorld();
    const startedAt = [5, 3, 3, 1, 4, 4, 2].map(
      (hoursAgo) => new Date(NOW - hoursAgo * HOUR_MS)
    );
    await seedSessions(
      world,
      startedAt.map((started) => ({
        status: SESSION_STATUS.INACTIVE,
        startedAt: started,
        endedAt: new Date(started.getTime() + MINUTE_MS),
        lastActivityAt: new Date(started.getTime() + MINUTE_MS),
        cost: 2.5,
      }))
    );
    const expected = await readSessionListOffsetPage(
      {
        organizationId: world.organizationId,
        filters: {
          sorts: [
            { column: "cost", dir: "desc" },
            { column: "started", dir: "asc" },
          ],
        },
      },
      { offset: 0, limit: 100 }
    );

    const pages = await walk(
      world,
      {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [
          { field: SessionListField.Cost, direction: ListSortDirection.Desc },
          { field: SessionListField.Started, direction: ListSortDirection.Asc },
        ],
      },
      2
    );
    const walked = pages.flatMap((page) => page.ids);

    expect(pages).toHaveLength(4);
    expect(walked).toEqual(expected.items.map((item) => item.artifactId));
    expect(new Set(walked).size).toBe(startedAt.length);
  });

  it("ISS-13708 AC-2 walks a Duration-only sort that ties on every row, every row once in identity order", async () => {
    const world = await seedSessionWorld();
    const ids = await seedKeyedSessions(
      world,
      Object.fromEntries(
        TIE_SEEDS.map(({ key, hoursAgo }) => [
          key,
          ended(hoursAgo * HOUR_MS, 30),
        ])
      )
    );

    const pages = await walk(
      world,
      {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [
          {
            field: SessionListField.Duration,
            direction: ListSortDirection.Desc,
          },
        ],
      },
      2
    );

    expect(pages.map((page) => keysOf(ids, page.ids))).toEqual(
      TIE_KEYS_IN_IDENTITY_ORDER
    );
  });

  it("ISS-13708 AC-2 walks an Owner-only sort that ties on every row, every row once in identity order", async () => {
    const world = await seedSessionWorld();
    const ids = await seedKeyedSessions(
      world,
      Object.fromEntries(
        TIE_SEEDS.map(({ key, hoursAgo, minutes }) => [
          key,
          {
            ...ended(hoursAgo * HOUR_MS, minutes),
            assigneeId: world.ownerIds[1],
          },
        ])
      )
    );

    const pages = await walk(
      world,
      {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [
          {
            field: SessionListField.Assignee,
            direction: ListSortDirection.Asc,
          },
        ],
      },
      2
    );

    expect(pages.map((page) => keysOf(ids, page.ids))).toEqual(
      TIE_KEYS_IN_IDENTITY_ORDER
    );
  });
});

const TIE_SEEDS = [
  { key: "d", hoursAgo: 3, minutes: 7 },
  { key: "a", hoursAgo: 5, minutes: 9 },
  { key: "f", hoursAgo: 4, minutes: 10 },
  { key: "b", hoursAgo: 2, minutes: 5 },
  { key: "g", hoursAgo: 6, minutes: 8 },
  { key: "c", hoursAgo: 7, minutes: 11 },
  { key: "e", hoursAgo: 8, minutes: 6 },
];
const TIE_KEYS_IN_IDENTITY_ORDER = [["g", "f"], ["e", "d"], ["c", "b"], ["a"]];

async function readPage(
  world: SessionWorld,
  listQuery: ListQueryExpression,
  limit: number,
  cursor?: string
): Promise<Page> {
  const read = await readSessionListKeyset(
    {
      pageMode: ListPageMode.Keyset,
      limit,
      listQuery,
      ...(cursor === undefined ? {} : { cursor }),
    },
    { organizationId: world.organizationId }
  );
  if (!read.ok) {
    throw new Error(`refused: ${read.refused.code}`);
  }
  return {
    ids: read.body.items.map((item) => item.id),
    total: read.body.total,
    nextCursor: read.body.nextCursor,
  };
}

async function walk(
  world: SessionWorld,
  listQuery: ListQueryExpression,
  limit: number
): Promise<Page[]> {
  const pages: Page[] = [];
  let cursor: string | undefined;
  do {
    const page = await readPage(world, listQuery, limit, cursor);
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== undefined && pages.length < MAX_PAGES);
  return pages;
}

function running(minutes: number) {
  return {
    status: SESSION_STATUS.ACTIVE,
    startedAt: new Date(NOW - minutes * MINUTE_MS),
    lastActivityAt: new Date(NOW - MINUTE_MS),
  };
}

function ended(agoMs: number, minutes: number) {
  const startedAt = NOW - agoMs;
  return {
    status: SESSION_STATUS.INACTIVE,
    startedAt: new Date(startedAt),
    endedAt: new Date(startedAt + minutes * MINUTE_MS),
    lastActivityAt: new Date(startedAt + minutes * MINUTE_MS),
  };
}
