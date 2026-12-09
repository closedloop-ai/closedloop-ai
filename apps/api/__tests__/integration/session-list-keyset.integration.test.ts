import { AgentSessionListCapability } from "@repo/api/src/types/agent-session-list-contract";
import { Priority } from "@repo/api/src/types/common";
import {
  LIST_PAGE_CAPABILITY,
  type ListFacetCounts,
  ListPageMode,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SessionStatusOrderingName } from "@repo/api/src/types/session-status-root-order";
import type { User } from "@repo/api/src/types/user";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOUR_MS,
  type SessionWorld,
  seedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import {
  createMockRequest,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import {
  readSessionListKeyset,
  readSessionListOffsetPage,
} from "@/app/agent-sessions/service/session-list-compiled-read";
import { SESSION_LIST_ID } from "@/app/agent-sessions/service/session-list-definition";
import type { AgentSessionListQuery } from "@/app/agent-sessions/validators";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  encodeListCursor,
  type ListCursorPayload,
  listQueryIdentity,
} from "@/lib/list-compiler/list-keyset-cursor";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

let mockAuthContext: AuthContext;
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown) =>
      handler(mockAuthContext, request, Promise.resolve({})),
}));

import { GET } from "@/app/agent-sessions/route";

const MAX_PAGES = 60;
const NOW = Date.now();

describeIfDb("Sessions keyset list", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each<[string, ListSortRule[] | undefined, AgentSessionListQuery["sorts"]]>(
    [
      ["the default order", undefined, undefined],
      [
        "duration ascending",
        [rule(SessionListField.Duration, ListSortDirection.Asc)],
        [{ column: "duration", dir: "asc" }],
      ],
      [
        "owner descending, then started ascending",
        [
          rule(SessionListField.User, ListSortDirection.Desc),
          rule(SessionListField.Started, ListSortDirection.Asc),
        ],
        [
          { column: "user", dir: "desc" },
          { column: "started", dir: "asc" },
        ],
      ],
      [
        "cost descending, then updated ascending",
        [
          rule(SessionListField.Cost, ListSortDirection.Desc),
          rule(SessionListField.Updated, ListSortDirection.Asc),
        ],
        [
          { column: "cost", dir: "desc" },
          { column: "updated", dir: "asc" },
        ],
      ],
    ]
  )(
    "walks %s to the end in the offset arm's order, with the total on the first page only",
    async (_, sorts, legacySorts) => {
      const world = await seedWalkCorpus();
      const expected = await readSessionListOffsetPage(
        {
          organizationId: world.organizationId,
          filters: legacySorts ? { sorts: legacySorts } : {},
        },
        { offset: 0, limit: 100 }
      );
      const pages = await walk(
        world,
        { version: LIST_QUERY_EXPRESSION_VERSION, sorts },
        4
      );

      expect(pages.flatMap((page) => page.ids)).toEqual(
        expected.items.map((item) => item.artifactId)
      );
      expect(pages[0]?.total).toBe(expected.total);
      expect(pages.slice(1).every((page) => page.total === undefined)).toBe(
        true
      );
      expect(pages.slice(1).every((page) => page.facets === undefined)).toBe(
        true
      );
    }
  );

  it("counts each facet option over every clause but the facet's own", async () => {
    const world = await seedWalkCorpus();
    const base: ListFilterClause[] = [
      anyOf(SessionListField.Harness, ["claude", "codex"]),
      anyOf(SessionListField.Cost, ["under_1", "unknown"]),
    ];
    const first = await readPage(world, {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: base,
    });
    const facets = first.facets ?? {};
    const checked: string[] = [];
    for (const [field, param] of Object.entries(FACET_LEGACY_PARAM)) {
      for (const option of facets[field]?.options ?? []) {
        const value = option.value ?? FACET_EMPTY_TOKEN[field];
        if (value === undefined) {
          continue;
        }
        const filters: AgentSessionListQuery = {
          ...legacyFilters(base.filter((clause) => clause.field !== field)),
          [param]: param === "quality" ? value : [value],
        };
        const { total } = await readSessionListOffsetPage(
          { organizationId: world.organizationId, filters },
          { offset: 0, limit: 1 }
        );
        expect(option.count, `${field}=${value}`).toBe(total);
        checked.push(field);
      }
    }
    expect(new Set(checked)).toEqual(new Set(Object.keys(FACET_LEGACY_PARAM)));
  });

  it("refuses a cursor replayed under another query identity", async () => {
    const world = await seedWalkCorpus();
    const first = await readPage(
      world,
      { version: LIST_QUERY_EXPRESSION_VERSION },
      2
    );
    expect(first.nextCursor).toBeDefined();
    const replayed = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        cursor: first.nextCursor,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [anyOf(SessionListField.Harness, ["claude"])],
        },
      },
      { organizationId: world.organizationId }
    );
    expect(replayed).toEqual({
      ok: false,
      refused: { code: ListPageRefusal.CursorQueryMismatch, details: {} },
    });
  });

  it("refuses a priority cursor issued before PLN-2230 D7, and resumes any other", async () => {
    const world = await seedWalkCorpus();
    const byPriority = sortedBy(SessionListField.Priority);
    const byDuration = sortedBy(SessionListField.Duration);

    expect(
      await readSessionListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 2,
          listQuery: byPriority,
          cursor: await preD7Cursor(world, byPriority),
        },
        { organizationId: world.organizationId }
      )
    ).toEqual({
      ok: false,
      refused: { code: ListPageRefusal.CursorQueryMismatch, details: {} },
    });
    const resumed = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        listQuery: byDuration,
        cursor: await preD7Cursor(world, byDuration),
      },
      { organizationId: world.organizationId }
    );
    expect(resumed.ok).toBe(true);
  });

  it("measures running durations to the first page's instant for the whole walk", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const world = await seedSessionWorld();
    const minute = 60_000;
    const [longer, running, shorter] = await seedSessions(world, [
      ended(NOW - 3 * HOUR_MS, 61 * minute),
      {
        status: SESSION_STATUS.ACTIVE,
        startedAt: new Date(NOW - 60 * minute),
        lastActivityAt: new Date(NOW - minute),
      },
      ended(NOW - 2 * HOUR_MS, 59 * minute),
    ]);
    const byDuration: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      sorts: [rule(SessionListField.Duration, ListSortDirection.Desc)],
    };
    const first = await readPage(world, byDuration, 1);
    expect(first.ids).toEqual([longer]);
    vi.setSystemTime(NOW + 5 * minute);

    expect(await walk(world, byDuration, 1, first.nextCursor)).toEqual([
      {
        ids: [running],
        total: undefined,
        facets: undefined,
        nextCursor: expect.any(String),
      },
      {
        ids: [shorter],
        total: undefined,
        facets: undefined,
        nextCursor: undefined,
      },
    ]);
  });

  it("searches the name, rename, external id, harness, repository and model literally", async () => {
    const world = await seedSessionWorld();
    const at = {
      startedAt: new Date(NOW - HOUR_MS),
      lastActivityAt: new Date(NOW),
    };
    const ids = await seedSessions(world, [
      { ...at, name: "xqzname" },
      { ...at, nameOverride: "xqzrenamed" },
      { ...at, externalSessionId: "ext-xqz" },
      { ...at, harness: "xqzharness" },
      { ...at, repo: "org/xqzrepo" },
      { ...at, model: "xqzmodel" },
      { ...at, name: "x%z" },
      { ...at, name: "unrelated" },
    ]);
    const search = async (term: string) =>
      (
        await readPage(
          world,
          { version: LIST_QUERY_EXPRESSION_VERSION },
          50,
          term
        )
      ).ids;

    expect(new Set(await search("XQZ"))).toEqual(new Set(ids.slice(0, 6)));
    expect(await search("x%z")).toEqual([ids[6]]);
  });

  it("serves the legacy request shape and the keyset shape from GET /agent-sessions", async () => {
    const world = await seedWalkCorpus();
    mockAuthContext = createTestAuthContext({
      user: {
        ...createTestAuthContext().user,
        organizationId: world.organizationId,
        id: world.ownerIds[0],
      } as User,
    });
    const legacy = await getJson("limit=3&offset=2&harnesses=claude");
    const keyset = await getJson(
      `pageMode=${ListPageMode.Keyset}&limit=3&${LIST_QUERY_EXPRESSION_PARAM}=${encodeURIComponent(
        JSON.stringify({
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [anyOf(SessionListField.Harness, ["claude"])],
        })
      )}`
    );
    const allClaude = await getJson("limit=100&harnesses=claude");

    expect(legacy.status).toBe(200);
    expect(legacy.body.data.pageInfo).toEqual({
      capability: AgentSessionListCapability.ServerPaginationV1,
      limit: 3,
      offset: 2,
    });
    expect(keyset.status).toBe(200);
    expect(keyset.body.data.pageInfo).toMatchObject({
      capability: LIST_PAGE_CAPABILITY,
      limit: 3,
    });
    expect(keyset.body.data.total).toBe(legacy.body.data.total);
    expect(keyset.body.data.hasMore).toBe(true);
    expect(typeof keyset.body.data.nextCursor).toBe("string");
    expect(keyset.body.data.items).toEqual(
      allClaude.body.data.items.slice(0, 3)
    );
    expect(legacy.body.data.items).toEqual(
      allClaude.body.data.items.slice(2, 5)
    );
  });

  it("refuses a legacy facet sent beside listQuery on the keyset shape", async () => {
    const world = await seedSessionWorld();
    mockAuthContext = createTestAuthContext({
      user: {
        ...createTestAuthContext().user,
        organizationId: world.organizationId,
        id: world.ownerIds[0],
      } as User,
    });
    const mixed = await getJson(
      `pageMode=${ListPageMode.Keyset}&limit=3&harnesses=claude&${LIST_QUERY_EXPRESSION_PARAM}=${encodeURIComponent(
        JSON.stringify({ version: LIST_QUERY_EXPRESSION_VERSION })
      )}`
    );
    expect(mixed.status).toBe(400);
    expect(mixed.body.code).toBe(ListQueryRefusal.Malformed);
  });
});

const FACET_LEGACY_PARAM: Record<string, keyof AgentSessionListQuery> = {
  [SessionListField.User]: "userIds",
  [SessionListField.Status]: "statuses",
  [SessionListField.Repo]: "repositories",
  [SessionListField.Harness]: "harnesses",
  [SessionListField.Model]: "models",
  [SessionListField.Autonomy]: "autonomyTiers",
  [SessionListField.Cost]: "costBuckets",
  [SessionListField.ChangePresence]: "changePresence",
  [SessionListField.PrAssociation]: "prAssociation",
  [SessionListField.Priority]: "priorities",
  [SessionListField.Quality]: "quality",
  [SessionListField.ProjectIds]: "projectIds",
};

const FACET_EMPTY_TOKEN: Record<string, string> = {
  [SessionListField.Priority]: PRIORITY_UNSET_VALUE,
};

type WalkedPage = {
  ids: string[];
  total?: number;
  facets?: ListFacetCounts;
  nextCursor?: string;
};

async function readPage(
  world: SessionWorld,
  listQuery: ListQueryExpression,
  limit = 50,
  search?: string,
  cursor?: string
): Promise<WalkedPage> {
  const read = await readSessionListKeyset(
    {
      pageMode: ListPageMode.Keyset,
      limit,
      listQuery,
      ...(search === undefined ? {} : { search }),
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
    facets: read.body.facets,
    nextCursor: read.body.nextCursor,
  };
}

async function walk(
  world: SessionWorld,
  listQuery: ListQueryExpression,
  limit: number,
  cursor?: string
): Promise<WalkedPage[]> {
  const pages: WalkedPage[] = [];
  let next = cursor;
  do {
    const page = await readPage(world, listQuery, limit, undefined, next);
    pages.push(page);
    next = page.nextCursor;
  } while (next !== undefined && pages.length < MAX_PAGES);
  return pages;
}

async function getJson(query: string) {
  const response = await GET(
    createMockRequest({ url: `http://localhost:3002/agent-sessions?${query}` }),
    { params: Promise.resolve({}) }
  );
  return { status: response.status, body: await response.json() };
}

function rule(field: string, direction: ListSortDirection): ListSortRule {
  return { field, direction };
}

function sortedBy(field: string): ListQueryExpression {
  return {
    version: LIST_QUERY_EXPRESSION_VERSION,
    sorts: [rule(field, ListSortDirection.Asc)],
  };
}

async function preD7Cursor(
  world: SessionWorld,
  listQuery: ListQueryExpression
): Promise<string> {
  const { nextCursor } = await readPage(world, listQuery, 2);
  if (nextCursor === undefined) {
    throw new Error("the first page issued no cursor");
  }
  const issued = JSON.parse(
    Buffer.from(nextCursor, "base64url").toString("utf8")
  ) as ListCursorPayload;
  return encodeListCursor({
    ...issued,
    q: listQueryIdentity({
      listId: SESSION_LIST_ID,
      scope: {
        organizationId: world.organizationId,
        statusOrdering: SessionStatusOrderingName.Vocabulary,
      },
      expression: listQuery,
      search: undefined,
      groupBy: undefined,
      groupKey: undefined,
    }),
  });
}

function anyOf(field: string, values: string[]): ListFilterClause {
  return { field, operator: ListFilterOperator.IsAnyOf, values };
}

function legacyFilters(
  clauses: readonly ListFilterClause[]
): AgentSessionListQuery {
  const filters: Record<string, unknown> = {};
  for (const clause of clauses) {
    if (clause.operator === ListFilterOperator.IsAnyOf) {
      filters[FACET_LEGACY_PARAM[clause.field] ?? clause.field] = clause.values;
    }
  }
  return filters as AgentSessionListQuery;
}

function ended(startMs: number, spanMs: number) {
  return {
    status: SESSION_STATUS.INACTIVE,
    startedAt: new Date(startMs),
    endedAt: new Date(startMs + spanMs),
    lastActivityAt: new Date(startMs + spanMs),
  };
}

async function seedWalkCorpus(): Promise<SessionWorld> {
  const world = await seedSessionWorld();
  const [ann, bob] = world.ownerIds;
  await seedSessions(
    world,
    Array.from({ length: 15 }, (_, index) => {
      const startedAt = new Date(NOW - (index + 2) * 3 * HOUR_MS);
      const running = index % 4 === 0;
      return {
        status: running ? SESSION_STATUS.ACTIVE : SESSION_STATUS.INACTIVE,
        startedAt,
        lastActivityAt: new Date(startedAt.getTime() + HOUR_MS),
        endedAt: running
          ? null
          : new Date(startedAt.getTime() + (index + 1) * 60_000),
        assigneeId: [ann, bob, null][index % 3] ?? null,
        priority: [Priority.Urgent, Priority.Low, null][index % 3] ?? null,
        harness: ["claude", "codex", "gemini"][index % 3] ?? "claude",
        model: ["opus", null][index % 2] ?? null,
        repo: ["alpha/one", "bravo/two", null][index % 3] ?? null,
        autonomy: [null, 20, 50, 90][index % 4] ?? null,
        cost: [null, 0.5, 0.5, 12][index % 4] ?? null,
        turns: index % 5 === 0 ? 0 : 2,
        filesChanged: index % 2,
        ...(index % 3 === 0 ? { pullRequests: [{ number: index }] } : {}),
        linkedProjectIds: index % 3 === 1 ? [...world.projectIds] : [],
      };
    })
  );
  return world;
}
