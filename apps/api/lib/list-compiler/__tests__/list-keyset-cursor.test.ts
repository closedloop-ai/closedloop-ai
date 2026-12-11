import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_CURSOR_MAX_LENGTH,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import { listPageRequestShape } from "@repo/api/src/types/list-page-contract-schema";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  LIST_QUERY_MAX_SORT_RULES,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  statementDeadline: vi.fn<
    (deadlineMs: number, read: () => Promise<unknown>) => Promise<unknown>
  >((_deadlineMs, read) => read()),
  tx: vi.fn<
    (
      run: () => unknown,
      options: {
        isolationLevel: Prisma.TransactionIsolationLevel;
        timeout: number;
      }
    ) => Promise<unknown>
  >((run) => Promise.resolve(run())),
}));

vi.mock("@repo/database", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  const db = { $queryRaw: mocks.queryRaw, $executeRaw: mocks.executeRaw };
  const withDb = Object.assign(
    (run: (client: typeof db) => unknown) => Promise.resolve(run(db)),
    { tx: mocks.tx }
  );
  return { ...actual, withDb };
});

vi.mock("@repo/database/statement-deadline", () => ({
  withStatementDeadline: mocks.statementDeadline,
}));

import { Prisma } from "@repo/database";
import {
  anyOf,
  FIXTURE_DEFINITION,
  FixtureField,
} from "@/__tests__/support/lib/list-compiler/list-compiler.test-fixtures";
import { MAX_TEXT_VALUE_LENGTH } from "@/app/custom-fields/utils";
import { ListSqlType } from "../list-definition";
import {
  checkListCursorKeys,
  encodeListCursor,
  issueListCursor,
  LIST_CURSOR_VERSION,
  type ListCursorKeySpec,
  type ListQueryIdentityInput,
  listQueryIdentity,
  readListCursor,
  resolveSpilledKeys,
} from "../list-keyset-cursor";
import { runListGroups, runListPage } from "../run-list-page";

const LIMIT = 2;
const NOW = new Date("2026-10-26T12:00:00.000Z");
const ID = [
  "0190a000-0000-7000-8000-000000000003",
  "0190a000-0000-7000-8000-000000000002",
  "0190a000-0000-7000-8000-000000000001",
];
const CREATED = [
  new Date("2026-10-03T00:00:00.000Z"),
  new Date("2026-10-02T00:00:00.000Z"),
  new Date("2026-10-01T00:00:00.000Z"),
];
const TOTAL = 7;

const IDENTITY_INPUT: ListQueryIdentityInput = {
  listId: "fixture",
  scope: { organizationId: "org-1" },
  expression: {
    version: LIST_QUERY_EXPRESSION_VERSION,
    filters: [
      anyOf(FixtureField.Color, ["red", "blue"]),
      anyOf(FixtureField.Size, ["s"]),
    ],
  },
  search: undefined,
  groupBy: undefined,
  groupKey: undefined,
};

const FROZEN_SINGLE_LEVEL_IDENTITY =
  "86c2c516ce5a3ed95944c0655f0c3a361e5a34b58314101bc3635db7747431e3";

const IDENTITY = listQueryIdentity({
  ...IDENTITY_INPUT,
  expression: { version: LIST_QUERY_EXPRESSION_VERSION },
});

function pageRow(index: number) {
  return { id: ID[index], k0: CREATED[index], k1: ID[index] };
}

const FACET_ROWS = [
  { g0: 0, g1: 1, f0: "red", f1: null, c0: 3, c1: 0 },
  { g0: 1, g1: 0, f0: null, f1: "s", c0: 0, c1: 2 },
];

function answer(rows: Record<string, unknown>[], onCount?: () => void) {
  mocks.queryRaw.mockImplementation((sql: Prisma.Sql) => {
    if (sql.text.includes("count(*)::int AS total")) {
      onCount?.();
      return Promise.resolve([{ total: TOTAL }]);
    }
    if (sql.text.includes("GROUPING SETS")) {
      return Promise.resolve(FACET_ROWS);
    }
    return Promise.resolve(rows);
  });
}

function namedRow(name: string, index: number) {
  return { id: ID[index], k0: name, k1: ID[index] };
}

function answerAnchored(
  anchor: Record<string, unknown> | undefined,
  rows: Record<string, unknown>[]
) {
  mocks.queryRaw.mockImplementation((sql: Prisma.Sql) =>
    Promise.resolve(
      sql.text.includes("ORDER BY") ? rows : [anchor].filter(Boolean)
    )
  );
}

function runByName(cursor?: string) {
  return runListPage({
    identity: IDENTITY,
    cursor,
    request: {
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [{ field: FixtureField.Name, direction: ListSortDirection.Asc }],
      },
      limit: LIMIT,
    },
    buildDefinition: () =>
      Promise.resolve({ ok: true, definition: FIXTURE_DEFINITION }),
    hydrate: (ids) => Promise.resolve(ids),
  });
}

function run(cursor?: string, aggregateTimeoutMs?: number) {
  return runListPage({
    identity: IDENTITY,
    cursor,
    aggregateTimeoutMs,
    request: {
      expression: { version: LIST_QUERY_EXPRESSION_VERSION },
      limit: LIMIT,
    },
    buildDefinition: () =>
      Promise.resolve({ ok: true, definition: FIXTURE_DEFINITION }),
    hydrate: (ids) => Promise.resolve(ids),
  });
}

describe("listQueryIdentity", () => {
  it("ignores the order of filters and of a clause's values", () => {
    expect(
      listQueryIdentity({
        ...IDENTITY_INPUT,
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            anyOf(FixtureField.Size, ["s"]),
            anyOf(FixtureField.Color, ["blue", "red"]),
          ],
        },
      })
    ).toBe(listQueryIdentity(IDENTITY_INPUT));
  });

  it("changes when the sort order, search or group changes", () => {
    const sorts = (first: string, second: string) =>
      listQueryIdentity({
        ...IDENTITY_INPUT,
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [
            { field: first, direction: ListSortDirection.Asc },
            { field: second, direction: ListSortDirection.Asc },
          ],
        },
      });
    const base = listQueryIdentity(IDENTITY_INPUT);
    expect(sorts(FixtureField.Name, FixtureField.Rank)).not.toBe(
      sorts(FixtureField.Rank, FixtureField.Name)
    );
    expect(listQueryIdentity({ ...IDENTITY_INPUT, search: "lamp" })).not.toBe(
      base
    );
    expect(
      listQueryIdentity({
        ...IDENTITY_INPUT,
        groupBy: "color",
        groupKey: "red",
      })
    ).not.toBe(base);
  });
});

describe("listQueryIdentity two-level groups (ISS-13111)", () => {
  const SINGLE_LEVEL = {
    ...IDENTITY_INPUT,
    groupBy: FixtureField.Color,
    groupKey: "red",
  };

  it("hashes a single-level identity to the digest it had before secondary groups existed", () => {
    expect(listQueryIdentity(SINGLE_LEVEL)).toBe(FROZEN_SINGLE_LEVEL_IDENTITY);
    expect(
      listQueryIdentity({
        ...SINGLE_LEVEL,
        secondaryGroupBy: undefined,
        secondaryGroupKey: undefined,
      })
    ).toBe(FROZEN_SINGLE_LEVEL_IDENTITY);
  });

  it("differs per cell, so a cursor from one cell is refused in its sibling", () => {
    const cell = (secondaryGroupKey: string) =>
      listQueryIdentity({
        ...SINGLE_LEVEL,
        secondaryGroupBy: FixtureField.Size,
        secondaryGroupKey,
      });
    expect(cell("s")).not.toBe(cell("m"));
    expect(cell("s")).not.toBe(listQueryIdentity(SINGLE_LEVEL));
    const cursor = encodeListCursor({
      v: LIST_CURSOR_VERSION,
      q: cell("s"),
      k: [CREATED[0]?.toISOString() ?? "", ID[0] ?? ""],
      t: NOW.getTime(),
    });
    expect(readListCursor(cursor, cell("m"))).toEqual({
      ok: false,
      code: ListPageRefusal.CursorQueryMismatch,
    });
  });
});

describe("readListCursor", () => {
  const keys = [CREATED[0]?.toISOString() ?? "", ID[0] ?? ""];

  it("refuses a cursor issued under another query identity", () => {
    const cursor = encodeListCursor({
      v: LIST_CURSOR_VERSION,
      q: listQueryIdentity(IDENTITY_INPUT),
      k: keys,
      t: NOW.getTime(),
    });
    expect(readListCursor(cursor, IDENTITY)).toEqual({
      ok: false,
      code: ListPageRefusal.CursorQueryMismatch,
    });
  });

  it("refuses a version it does not read", () => {
    const cursor = Buffer.from(
      JSON.stringify({ v: 2, q: IDENTITY, k: keys, t: 0 })
    ).toString("base64url");
    expect(readListCursor(cursor, IDENTITY)).toEqual({
      ok: false,
      code: ListPageRefusal.CursorVersionUnsupported,
    });
  });

  it("refuses bytes that are not a cursor", () => {
    expect(readListCursor("bm90LWpzb24", IDENTITY)).toEqual({
      ok: false,
      code: ListPageRefusal.CursorMalformed,
    });
  });

  it("refuses a traversal instant past the last four-digit-year instant", () => {
    const at = (t: number) =>
      readListCursor(
        encodeListCursor({ v: LIST_CURSOR_VERSION, q: IDENTITY, k: keys, t }),
        IDENTITY
      );
    const lastPgInstantMs = Date.parse("9999-12-31T23:59:59.999Z");
    expect(at(lastPgInstantMs)).toMatchObject({ ok: true });
    for (const t of [lastPgInstantMs + 1, 8_640_000_000_000_000, -1]) {
      expect(at(t)).toEqual({
        ok: false,
        code: ListPageRefusal.CursorMalformed,
      });
    }
  });
});

describe("checkListCursorKeys", () => {
  const specs = [
    { type: ListSqlType.Timestamp, nullable: false },
    { type: ListSqlType.Uuid, nullable: false },
  ];

  it("refuses a wrong arity, a wrong type, or an empty non-nullable key", () => {
    expect(checkListCursorKeys([ID[0]], specs)).toBeNull();
    expect(
      checkListCursorKeys(["2026-10-01T00:00:00.000Z", ID[0], ID[1]], specs)
    ).toBeNull();
    expect(
      checkListCursorKeys(["2026-10-01T00:00:00.000Z", "not-a-uuid"], specs)
    ).toBeNull();
    expect(checkListCursorKeys([null, ID[0]], specs)).toBeNull();
  });

  it("admits only the ISO instant form the server issues, from year 1", () => {
    for (const timestamp of [
      "1",
      "2026-10-01",
      "2026-02-30T00:00:00.000Z",
      "0000-01-01T00:00:00.000Z",
    ]) {
      expect(checkListCursorKeys([timestamp, ID[0]], specs)).toBeNull();
    }
    expect(
      checkListCursorKeys(["0001-01-01T00:00:00.000Z", ID[0]], specs)
    ).toEqual(["0001-01-01T00:00:00.000Z", ID[0]]);
  });
});

describe("issueListCursor", () => {
  const text = (nullable: boolean): ListCursorKeySpec => ({
    type: ListSqlType.Text,
    nullable,
  });
  const uuid: ListCursorKeySpec = { type: ListSqlType.Uuid, nullable: false };
  const issue = (k: (string | null)[], specs: ListCursorKeySpec[]) =>
    issueListCursor(
      { v: LIST_CURSOR_VERSION, q: IDENTITY, k, t: NOW.getTime() },
      specs
    );
  const cursorParam = listPageRequestShape(1).cursor;

  it("carries a max-length custom TEXT value by digest, in a cursor the route reads back", () => {
    const value = "\u0001".repeat(MAX_TEXT_VALUE_LENGTH);
    const specs = [text(true), uuid];
    const cursor = issue([value, ID[0] ?? ""], specs);
    expect(cursor.length).toBeLessThanOrEqual(LIST_PAGE_CURSOR_MAX_LENGTH);
    expect(cursorParam.safeParse(cursor).success).toBe(true);
    const read = readListCursor(cursor, IDENTITY);
    if (!read.ok) {
      throw new Error(`refused: ${read.code}`);
    }
    expect(read.spilled).toEqual([0]);
    const checked = checkListCursorKeys(read.keys, specs, read.spilled);
    if (checked === null) {
      throw new Error("expected the issued keys to check");
    }
    expect(resolveSpilledKeys(checked, read.spilled, { k0: value })).toEqual([
      value,
      ID[0],
    ]);
  });

  it("spills the longest text value first and keeps the rest inline", () => {
    const short = "s".repeat(1500);
    const long = "l".repeat(2500);
    const read = readListCursor(
      issue([short, long, ID[0] ?? ""], [text(false), text(false), uuid]),
      IDENTITY
    );
    expect(read).toMatchObject({ ok: true, spilled: [1] });
    expect(read.ok && read.keys[0]).toBe(short);
  });

  it("fits the widest tuple a list can order by once every text value is spilled", () => {
    const width = LIST_QUERY_MAX_SORT_RULES * 3 + 1;
    const cursor = issue(
      [...Array.from({ length: width }, () => "x".repeat(5000)), ID[0] ?? ""],
      [...Array.from({ length: width }, () => text(false)), uuid]
    );
    expect(cursorParam.safeParse(cursor).success).toBe(true);
  });

  it.each([
    ["control characters, six JSON bytes each", "\u0001"],
    ["a two-byte UTF-8 character", "é"],
  ])(
    "spills values no longer than a digest that encode wider: %s",
    (_, char) => {
      const value = char.repeat(43);
      const width = LIST_QUERY_MAX_SORT_RULES * 3 + 1;
      const cursor = issue(
        [...Array.from({ length: width }, () => value), ID[0] ?? ""],
        [...Array.from({ length: width }, () => text(false)), uuid]
      );
      expect(cursorParam.safeParse(cursor).success).toBe(true);
    }
  );
});

describe("checkListCursorKeys spilled keys", () => {
  const specs = [
    { type: ListSqlType.Text, nullable: false },
    { type: ListSqlType.Timestamp, nullable: false },
    { type: ListSqlType.Uuid, nullable: false },
  ];
  const digest = "A".repeat(43);
  const at = "2026-10-01T00:00:00.000Z";

  it("admits a digest in a text key other than the tiebreak", () => {
    expect(checkListCursorKeys([digest, at, ID[0]], specs, [0])).toEqual([
      digest,
      at,
      ID[0],
    ]);
  });

  it("refuses a spilled index on a non-text key, the tiebreak, twice, or without a digest", () => {
    expect(checkListCursorKeys([digest, at, ID[0]], specs, [1])).toBeNull();
    const textKey = { type: ListSqlType.Text, nullable: false };
    expect(
      checkListCursorKeys([digest, digest], [textKey, textKey], [1])
    ).toBeNull();
    expect(checkListCursorKeys([digest, at, ID[0]], specs, [0, 0])).toBeNull();
    expect(checkListCursorKeys(["plain", at, ID[0]], specs, [0])).toBeNull();
  });
});

describe("runListPage cursor round-trip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the first-page snapshot open for the observed ISS-14444 workload", async () => {
    let elapsedMs = 0;
    let timeoutMs = 0;
    const expired = Object.assign(new Error("Facet savepoint expired"), {
      code: "P2028",
    });
    mocks.tx.mockImplementation(async (read, options) => {
      elapsedMs = 0;
      timeoutMs = options.timeout;
      return await read();
    });
    answer([pageRow(0), pageRow(1), pageRow(2)], () => {
      elapsedMs = 36_167;
    });
    mocks.executeRaw.mockImplementation((sql: Prisma.Sql) => {
      if (sql.text.startsWith("SAVEPOINT") && elapsedMs > timeoutMs) {
        return Promise.reject(expired);
      }
      return Promise.resolve();
    });

    await expect(run()).rejects.toBe(expired);
    const result = await run(undefined, 55_000);

    expect(mocks.tx.mock.calls).toEqual([
      [
        expect.any(Function),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 30_000,
        },
      ],
      [
        expect.any(Function),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 55_000,
        },
      ],
    ]);
    if (!(result.ok && result.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    expect(result.page).toMatchObject({
      items: [ID[0], ID[1]],
      hasMore: true,
      total: TOTAL,
      facets: {
        [FixtureField.Color]: {
          availability: BranchListFacetAvailability.Complete,
          options: [{ value: "red", count: 3 }],
        },
        [FixtureField.Size]: {
          availability: BranchListFacetAvailability.Complete,
          options: [{ value: "s", count: 2 }],
        },
      },
    });
    expect(readListCursor(result.page.nextCursor, IDENTITY)).toEqual({
      ok: true,
      keys: [CREATED[1]?.toISOString(), ID[1]],
      spilled: [],
      traversalMs: NOW.getTime(),
    });
  });

  it("keeps the default snapshot budget on a later page when the caller passes the aggregate budget", async () => {
    answer([pageRow(0), pageRow(1), pageRow(2)]);
    const first = await run();
    if (!(first.ok && first.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    mocks.tx.mockClear();
    mocks.queryRaw.mockClear();

    const later = await run(first.page.nextCursor, 55_000);

    expect(mocks.tx.mock.calls).toEqual([
      [
        expect.any(Function),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 30_000,
        },
      ],
    ]);
    expect(later.ok).toBe(true);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    if (later.ok) {
      expect(later.page.total).toBeUndefined();
      expect(later.page.facets).toBeUndefined();
    }
  });

  it("bounds every statement of a snapshot by the snapshot's own deadline (ISS-14706)", async () => {
    const opened: string[] = [];
    mocks.tx.mockImplementation(async (read, options) => {
      opened.push(`BEGIN ${options.timeout}`);
      return await read();
    });
    mocks.statementDeadline.mockImplementation(async (deadlineMs, read) => {
      opened.push(`DEADLINE ${deadlineMs - NOW.getTime()}`);
      return await read();
    });
    answer([pageRow(0), pageRow(1), pageRow(2)]);
    let hydratedInside = false;

    const first = await runListPage({
      identity: IDENTITY,
      aggregateTimeoutMs: 55_000,
      request: {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: LIMIT,
      },
      buildDefinition: () =>
        Promise.resolve({ ok: true, definition: FIXTURE_DEFINITION }),
      hydrate: (ids) => {
        hydratedInside = opened.length === 2;
        return Promise.resolve(ids);
      },
    });
    if (!(first.ok && first.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    await run(first.page.nextCursor, 55_000);
    await runListGroups({
      identity: IDENTITY,
      request: {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: LIMIT,
        groupHeadersBy: FixtureField.Color,
      },
      buildDefinition: () =>
        Promise.resolve({ ok: true, definition: FIXTURE_DEFINITION }),
    });

    expect(hydratedInside).toBe(true);
    expect(opened).toEqual([
      "BEGIN 55000",
      "DEADLINE 55000",
      "BEGIN 30000",
      "DEADLINE 30000",
      "BEGIN 30000",
      "DEADLINE 30000",
    ]);
  });

  it("issues no cursor when the page is exactly the limit", async () => {
    answer([pageRow(0), pageRow(1)]);
    const result = await run();
    expect(result).toEqual({
      ok: true,
      page: {
        items: [ID[0], ID[1]],
        hasMore: false,
        total: TOTAL,
        facets: {
          [FixtureField.Color]: {
            availability: BranchListFacetAvailability.Complete,
            options: [{ value: "red", count: 3 }],
          },
          [FixtureField.Size]: {
            availability: BranchListFacetAvailability.Complete,
            options: [{ value: "s", count: 2 }],
          },
        },
        pageInfo: {
          capability: LIST_PAGE_CAPABILITY,
          limit: LIMIT,
          now: NOW.toISOString(),
        },
      },
    });
  });

  it("skips count and facets on a cell member page", async () => {
    answer([pageRow(0)]);
    const result = await runListPage({
      identity: IDENTITY,
      includeAggregates: false,
      request: {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: LIMIT,
        group: { field: FixtureField.Color, key: "red" },
      },
      buildDefinition: () =>
        Promise.resolve({ ok: true, definition: FIXTURE_DEFINITION }),
      hydrate: (ids) => Promise.resolve(ids),
    });
    expect(result.ok).toBe(true);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    if (result.ok) {
      expect(result.page.total).toBeUndefined();
      expect(result.page.facets).toBeUndefined();
    }
  });

  it("keeps rows and total when a facet statement fails", async () => {
    answer([pageRow(0)]);
    mocks.queryRaw.mockImplementation((sql: Prisma.Sql) => {
      if (sql.text.includes("GROUPING SETS")) {
        return Promise.reject(new Error("facet unavailable"));
      }
      if (sql.text.includes("count(*)::int AS total")) {
        return Promise.resolve([{ total: TOTAL }]);
      }
      return Promise.resolve([pageRow(0)]);
    });
    const result = await run();
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.page.items).toEqual([ID[0]]);
      expect(result.page.total).toBe(TOTAL);
      expect(result.page.facets?.[FixtureField.Color]?.availability).toBe(
        BranchListFacetAvailability.Unavailable
      );
    }
    expect(
      mocks.executeRaw.mock.calls
        .map(([sql]) => (sql as Prisma.Sql).text)
        .join(" ")
    ).toContain("ROLLBACK TO SAVEPOINT list_facet_read");
  });

  it("cursors from the last served row, not the probe row, one past the limit", async () => {
    answer([pageRow(0), pageRow(1), pageRow(2)]);
    const first = await run();
    if (!(first.ok && first.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    expect(first.page.items).toEqual([ID[0], ID[1]]);
    expect(first.page.hasMore).toBe(true);
    expect(readListCursor(first.page.nextCursor, IDENTITY)).toEqual({
      ok: true,
      keys: [CREATED[1]?.toISOString(), ID[1]],
      spilled: [],
      traversalMs: NOW.getTime(),
    });

    mocks.queryRaw.mockClear();
    answer([pageRow(2)]);
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    const second = await run(first.page.nextCursor);
    const [pageSql] = mocks.queryRaw.mock.calls.map(
      ([sql]) => sql as Prisma.Sql
    );
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(pageSql?.values).toContain(ID[1]);
    expect(second).toEqual({
      ok: true,
      page: {
        items: [ID[2]],
        hasMore: false,
        pageInfo: {
          capability: LIST_PAGE_CAPABILITY,
          limit: LIMIT,
          now: NOW.toISOString(),
        },
      },
    });
  });

  it("reads a spilled key back from the anchor row before paging past it", async () => {
    const name = "n".repeat(LIST_PAGE_CURSOR_MAX_LENGTH);
    answer([namedRow(name, 0), namedRow(name, 1), namedRow(name, 2)]);
    const first = await runByName();
    if (!(first.ok && first.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    expect(readListCursor(first.page.nextCursor, IDENTITY)).toMatchObject({
      ok: true,
      spilled: [0],
    });

    mocks.queryRaw.mockClear();
    answerAnchored({ k0: name, k1: ID[1] }, [namedRow(name, 2)]);
    const second = await runByName(first.page.nextCursor);
    const [anchorSql, pageSql] = mocks.queryRaw.mock.calls.map(
      ([sql]) => sql as Prisma.Sql
    );
    expect(anchorSql?.values).toContain(ID[1]);
    expect(pageSql?.values).toContain(name);
    expect(second).toMatchObject({ ok: true, page: { items: [ID[2]] } });
  });

  it("refuses a spilled cursor whose anchor row changed or left the list", async () => {
    const name = "n".repeat(LIST_PAGE_CURSOR_MAX_LENGTH);
    answer([namedRow(name, 0), namedRow(name, 1), namedRow(name, 2)]);
    const first = await runByName();
    if (!(first.ok && first.page.nextCursor)) {
      throw new Error("expected a next cursor");
    }
    const refused = {
      ok: false,
      refused: { code: ListPageRefusal.CursorAnchorChanged, details: {} },
    };
    answerAnchored({ k0: `${name}!`, k1: ID[1] }, [namedRow(name, 2)]);
    expect(await runByName(first.page.nextCursor)).toEqual(refused);
    answerAnchored(undefined, [namedRow(name, 2)]);
    expect(await runByName(first.page.nextCursor)).toEqual(refused);
  });

  it("refuses a cursor whose keys do not fit the compiled order", async () => {
    answer([]);
    const cursor = encodeListCursor({
      v: LIST_CURSOR_VERSION,
      q: IDENTITY,
      k: [ID[0] ?? ""],
      t: NOW.getTime(),
    });
    expect(await run(cursor)).toEqual({
      ok: false,
      refused: { code: ListPageRefusal.CursorMalformed, details: {} },
    });
  });
});
