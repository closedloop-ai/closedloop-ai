import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { User } from "@repo/api/src/types/user";
import { keys } from "@repo/database/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOUR_MS,
  type SessionSpec,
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
  readSessionListKeysetGroups,
} from "@/app/agent-sessions/service/session-list-compiled-read";
import type { AuthContext } from "@/lib/auth/with-auth";
import type * as FeatureFlagIdentity from "@/lib/feature-flag-identity";
import { INDEX_KEY_MAX_BYTES } from "@/lib/index-key-projection";

const mocks = vi.hoisted(() => ({ flag: vi.fn() }));
vi.mock("@/lib/feature-flag-identity", async (importOriginal) => ({
  ...(await importOriginal<typeof FeatureFlagIdentity>()),
  isFeatureFlagEnabledForAnyIdentity: mocks.flag,
}));

let mockAuthContext: AuthContext;
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown) =>
      handler(mockAuthContext, request, Promise.resolve({})),
}));

import { GET } from "@/app/agent-sessions/route";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const MAX_PAGES = 20;

const ENDED_ONLY: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  filters: [
    {
      field: SessionListField.Status,
      operator: ListFilterOperator.IsAnyOf,
      values: [SESSION_STATUS.INACTIVE],
    },
  ],
};

describeIfDb("Sessions keyset groups", () => {
  beforeEach(() => {
    mocks.flag.mockReset();
    mocks.flag.mockResolvedValue(false);
  });

  it("counts each group over the whole filtered set, merging a harness's stored case", async () => {
    const world = await seedSessionWorld();
    await seedSessions(world, [
      session(1, { harness: "Claude", model: "opus" }),
      session(2, { harness: "Claude", model: "opus" }),
      session(3, { harness: "codex", model: null }),
      session(4, { harness: "codex", model: "opus" }),
      session(5, { harness: "codex", status: SESSION_STATUS.ERROR }),
      session(6, { harness: "claude", model: null }),
    ]);

    const harness = await readGroups(world, SessionListField.Harness);
    const nested = await readGroups(
      world,
      SessionListField.Harness,
      SessionListField.Model
    );

    expect(harness).toEqual({
      groups: [
        { key: "claude", count: 3 },
        { key: "codex", count: 2 },
      ],
      total: 5,
    });
    expect(nested.groups).toEqual([
      {
        key: "claude",
        count: 3,
        subgroups: [
          { key: "opus", count: 2 },
          { key: null, count: 1 },
        ],
      },
      {
        key: "codex",
        count: 2,
        subgroups: [
          { key: "opus", count: 1 },
          { key: null, count: 1 },
        ],
      },
    ]);
  });

  it("walks one group's members with its own cursor, the empty group too, every row once", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(world, [
      session(1, { model: null }),
      session(2, { model: "opus" }),
      session(3, { model: null }),
      session(4, { model: null }),
      session(5, { model: "opus" }),
      session(6, { model: null, status: SESSION_STATUS.ERROR }),
    ]);
    const [newest, , third, fourth] = ids;

    const pages = await walkGroup(
      world,
      SessionListField.Model,
      LIST_PAGE_EMPTY_GROUP_KEY
    );
    const opus = await walkGroup(world, SessionListField.Model, "opus");

    expect(pages).toEqual([
      { ids: [newest, third], total: undefined, more: true },
      { ids: [fourth], total: undefined, more: false },
    ]);
    expect(opus.flatMap((page) => page.ids)).toEqual([ids[1], ids[4]]);
  });

  it("folds a blank model into the empty group, whose rows its groupKey reaches", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(world, [
      session(1, { model: "" }),
      session(2, { model: "opus" }),
      session(3, { model: null }),
    ]);

    const headers = await readGroups(world, SessionListField.Model);
    const empty = await walkGroup(
      world,
      SessionListField.Model,
      LIST_PAGE_EMPTY_GROUP_KEY
    );

    expect(headers.groups).toEqual([
      { key: "opus", count: 1 },
      { key: null, count: 2 },
    ]);
    expect(empty.flatMap((page) => page.ids)).toEqual([ids[0], ids[2]]);
  });

  it("serves headers for view=groups and one group's rows for its groupKey from GET /agent-sessions", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(world, [
      session(1, { model: "opus" }),
      session(2, { model: null }),
      session(3, { model: "opus" }),
    ]);
    signInAs(world);
    const keyset = `pageMode=${ListPageMode.Keyset}&limit=2&${LIST_QUERY_EXPRESSION_PARAM}=${encodeURIComponent(
      JSON.stringify(ENDED_ONLY)
    )}`;
    const grouped = `${keyset}&groupBy=${SessionListField.Model}`;

    const headers = await getJson(`${grouped}&view=${ListPageView.Groups}`);
    const members = await getJson(
      `${grouped}&groupKey=opus&includeAggregates=false`
    );
    const ungroupedWithoutAggregates = await getJson(
      `${keyset}&includeAggregates=false`
    );

    expect(headers.status).toBe(200);
    expect(headers.body.data.groups).toEqual([
      { key: "opus", count: 2 },
      { key: null, count: 1 },
    ]);
    expect(headers.body.data.total).toBe(3);
    expect(headers.body.data.items).toBeUndefined();
    expect(members.status).toBe(200);
    expect(
      members.body.data.items.map((item: { id: string }) => item.id)
    ).toEqual([ids[0], ids[2]]);
    expect(members.body.data.total).toBeUndefined();
    expect(ungroupedWithoutAggregates.status).toBe(400);
  });

  it("groups a stored status outside the lifecycle set under Active, ranking status headers by D5 under a row sort that names no status", async () => {
    const world = await seedSessionWorld();
    const ids = await seedSessions(world, [
      session(1, { status: SESSION_STATUS.INACTIVE }),
      session(2, { status: "waiting" }),
      session(3, { status: SESSION_STATUS.ERROR }),
      session(4, { status: SESSION_STATUS.ACTIVE }),
      session(5, { status: "running" }),
    ]);
    const viewer = {
      organizationId: world.organizationId,
      viewerId: world.ownerIds[0],
      clerkUserId: "clerk-1",
    };
    const grouped = {
      pageMode: ListPageMode.Keyset,
      limit: 10,
      groupBy: SessionListField.Status,
    } as const;

    const raw = await readSessionListKeysetGroups(
      { ...grouped, view: ListPageView.Groups },
      viewer
    );
    mocks.flag.mockResolvedValue(true);
    const rootFirst = await readSessionListKeysetGroups(
      { ...grouped, view: ListPageView.Groups },
      viewer
    );
    const active = await readSessionListKeyset(
      { ...grouped, groupKey: SESSION_STATUS.ACTIVE },
      viewer
    );

    expect(raw.ok && raw.body.groups).toEqual([
      { key: SESSION_STATUS.ACTIVE, count: 3 },
      { key: SESSION_STATUS.ERROR, count: 1 },
      { key: SESSION_STATUS.INACTIVE, count: 1 },
    ]);
    expect(rootFirst.ok && rootFirst.body.groups).toEqual([
      { key: SESSION_STATUS.ACTIVE, count: 3 },
      { key: SESSION_STATUS.INACTIVE, count: 1 },
      { key: SESSION_STATUS.ERROR, count: 1 },
    ]);
    expect(active.ok && active.body.items.map((item) => item.id)).toEqual([
      ids[1],
      ids[3],
      ids[4],
    ]);
  });

  it("opens the group of a model key as long as ingest stores one", async () => {
    const world = await seedSessionWorld();
    const longModel = "m".repeat(INDEX_KEY_MAX_BYTES);
    const ids = await seedSessions(world, [session(1, { model: longModel })]);
    signInAs(world);
    const grouped = `pageMode=${ListPageMode.Keyset}&limit=2&groupBy=${SessionListField.Model}`;

    const headers = await getJson(`${grouped}&view=${ListPageView.Groups}`);
    const members = await getJson(
      `${grouped}&groupKey=${encodeURIComponent(longModel)}`
    );

    expect(headers.body.data.groups).toEqual([{ key: longModel, count: 1 }]);
    expect(members.status).toBe(200);
    expect(
      members.body.data.items.map((item: { id: string }) => item.id)
    ).toEqual(ids);
  });
});

function session(
  hoursAgo: number,
  overrides: Partial<SessionSpec> = {}
): SessionSpec {
  const startedAt = new Date(NOW - hoursAgo * HOUR_MS);
  return {
    status: SESSION_STATUS.INACTIVE,
    startedAt,
    endedAt: new Date(startedAt.getTime() + 60_000),
    lastActivityAt: new Date(startedAt.getTime() + 60_000),
    ...overrides,
  };
}

async function readGroups(
  world: SessionWorld,
  groupBy: string,
  secondaryGroupBy?: string
) {
  const read = await readSessionListKeysetGroups(
    {
      pageMode: ListPageMode.Keyset,
      limit: 2,
      listQuery: ENDED_ONLY,
      view: ListPageView.Groups,
      groupBy,
      ...(secondaryGroupBy === undefined ? {} : { secondaryGroupBy }),
    },
    { organizationId: world.organizationId }
  );
  if (!read.ok) {
    throw new Error(`refused: ${read.refused.code}`);
  }
  return { groups: read.body.groups, total: read.body.total };
}

function signInAs(world: SessionWorld) {
  mockAuthContext = createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      organizationId: world.organizationId,
      id: world.ownerIds[0],
    } as User,
  });
}

async function getJson(query: string) {
  const response = await GET(
    createMockRequest({ url: `http://localhost:3002/agent-sessions?${query}` }),
    { params: Promise.resolve({}) }
  );
  return { status: response.status, body: await response.json() };
}

async function walkGroup(
  world: SessionWorld,
  groupBy: string,
  groupKey: string
) {
  const pages: { ids: string[]; total?: number; more: boolean }[] = [];
  let cursor: string | undefined;
  do {
    const read = await readSessionListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 2,
        listQuery: ENDED_ONLY,
        groupBy,
        groupKey,
        includeAggregates: false,
        ...(cursor === undefined ? {} : { cursor }),
      },
      { organizationId: world.organizationId }
    );
    if (!read.ok) {
      throw new Error(`refused: ${read.refused.code}`);
    }
    pages.push({
      ids: read.body.items.map((item) => item.id),
      total: read.body.total,
      more: read.body.hasMore,
    });
    cursor = read.body.nextCursor;
  } while (cursor !== undefined && pages.length < MAX_PAGES);
  return pages;
}
