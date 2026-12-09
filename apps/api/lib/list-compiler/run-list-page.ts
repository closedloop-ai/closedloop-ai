import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  LIST_PAGE_CAPABILITY,
  type ListFacetCounts,
  type ListPage,
  type ListPageGroups,
  type ListPageInfo,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import type {
  ListQueryRefusal,
  ListQueryRefusalDetails,
} from "@repo/api/src/types/list-query-expression";
import {
  type ListGroupHeaderRow,
  listGroupHeaders,
} from "@repo/api/src/utils/list-group-headers";
import { Prisma, withDb } from "@repo/database";
import { withStatementDeadline } from "@repo/database/statement-deadline";
import {
  type CompiledListQuery,
  compileListQuery,
  type ListCompileRequest,
} from "./compile-list-query";
import type { ListDefinition } from "./list-definition";
import { readListFacetRows } from "./list-facet-sql";
import {
  checkListCursorKeys,
  issueListCursor,
  LIST_CURSOR_VERSION,
  listCursorValueOf,
  readListCursor,
  resolveSpilledKeys,
} from "./list-keyset-cursor";
import { keyAliasName, type ListCursorValue } from "./list-order-sql";

export const LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS = 30_000;

export type ListReadRefused = {
  code: ListQueryRefusal | ListPageRefusal;
  details: ListQueryRefusalDetails;
};

export type ListDefinitionResult =
  | { ok: true; definition: ListDefinition }
  | { ok: false; refused: ListReadRefused };

export type RunListReadInput = {
  identity: string;
  cursor?: string;
  request: ListCompileRequest;
  includeAggregates?: boolean;
  buildDefinition: (now: Date) => Promise<ListDefinitionResult>;
};

export type RunListPageResult<Row> =
  | { ok: true; page: ListPage<Row> }
  | { ok: false; refused: ListReadRefused };

export type RunListGroupsResult =
  | { ok: true; groups: ListPageGroups }
  | { ok: false; refused: ListReadRefused };

export async function runListPage<Row>(
  input: RunListReadInput & {
    aggregateTimeoutMs?: number;
    hydrate: (ids: string[]) => Promise<Row[]>;
  }
): Promise<RunListPageResult<Row>> {
  const cursor = readCursorInput(input);
  if (!cursor.ok) {
    return cursor;
  }
  const readsAggregates =
    cursor.keys === undefined && input.includeAggregates !== false;
  const timeout = readsAggregates ? input.aggregateTimeoutMs : undefined;
  return await inListSnapshot(async () => {
    const prepared = await prepare(input, cursor.now);
    if (!prepared.ok) {
      return prepared;
    }
    const { compiled } = prepared;
    const checked =
      cursor.keys === undefined
        ? undefined
        : checkListCursorKeys(cursor.keys, compiled.keys, cursor.spilled);
    if (checked === null) {
      return refusedWith(ListPageRefusal.CursorMalformed);
    }
    const after = await resolveAfter(compiled, checked, cursor.spilled);
    if (after === null) {
      return refusedWith(ListPageRefusal.CursorAnchorChanged);
    }
    const rows = await queryRows(compiled.pageSql(after));
    const pageRows = rows.slice(0, input.request.limit);
    const hasMore = rows.length > input.request.limit;
    const items = await input.hydrate(pageRows.map((row) => String(row.id)));
    const last = pageRows.at(-1);
    const page: ListPage<Row> = {
      items,
      hasMore,
      pageInfo: pageInfo(input.request.limit, cursor.now),
    };
    if (hasMore && last) {
      page.nextCursor = issueListCursor(
        {
          v: LIST_CURSOR_VERSION,
          q: input.identity,
          k: compiled.keys.map((_, index) =>
            listCursorValueOf(last[keyAliasName(index)])
          ),
          t: cursor.now.getTime(),
        },
        compiled.keys
      );
    }
    if (readsAggregates) {
      page.total = await readTotal(compiled.countSql);
      if (compiled.facetStatements.length > 0) {
        page.facets = await readFacets(compiled.facetStatements);
      }
    }
    return { ok: true, page };
  }, timeout);
}

async function readFacets(
  statements: CompiledListQuery["facetStatements"]
): Promise<ListFacetCounts> {
  const facets: ListFacetCounts = Object.create(null);
  for (const statement of statements) {
    await executeRaw(Prisma.sql`SAVEPOINT list_facet_read`);
    try {
      Object.assign(
        facets,
        readListFacetRows(statement.facets, await queryRows(statement.sql))
      );
    } catch {
      await executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT list_facet_read`);
      for (const facet of statement.facets) {
        facets[facet.field] = {
          availability: BranchListFacetAvailability.Unavailable,
          options: [],
        };
      }
    }
    await executeRaw(Prisma.sql`RELEASE SAVEPOINT list_facet_read`);
  }
  return facets;
}

export async function runListGroups(
  input: RunListReadInput
): Promise<RunListGroupsResult> {
  const now = new Date();
  return await inListSnapshot(async () => {
    const prepared = await prepare(input, now);
    if (!prepared.ok) {
      return prepared;
    }
    const { groupHeaderSql, countSql } = prepared.compiled;
    if (groupHeaderSql === null) {
      throw new Error("runListGroups: the request names no groupHeadersBy");
    }
    const groups = listGroupHeaders(
      await withDb((db) => db.$queryRaw<ListGroupHeaderRow[]>(groupHeaderSql)),
      hasSecondaryGroup(input.request)
    );
    return {
      ok: true,
      groups: {
        groups,
        total: await readTotal(countSql),
        pageInfo: pageInfo(input.request.limit, now),
      },
    };
  });
}

type CursorInput =
  | { ok: true; now: Date; keys?: unknown[]; spilled: number[] }
  | { ok: false; refused: ListReadRefused };

function readCursorInput(input: RunListReadInput): CursorInput {
  if (input.cursor === undefined) {
    return { ok: true, now: new Date(), spilled: [] };
  }
  const read = readListCursor(input.cursor, input.identity);
  if (!read.ok) {
    return refusedWith(read.code);
  }
  return {
    ok: true,
    now: new Date(read.traversalMs),
    keys: read.keys,
    spilled: read.spilled,
  };
}

async function resolveAfter(
  compiled: CompiledListQuery,
  checked: ListCursorValue[] | undefined,
  spilled: readonly number[]
): Promise<ListCursorValue[] | undefined | null> {
  if (checked === undefined || spilled.length === 0) {
    return checked;
  }
  const [anchor] = await queryRows(compiled.anchorSql(checked));
  return resolveSpilledKeys(checked, spilled, anchor);
}

async function prepare(
  input: RunListReadInput,
  now: Date
): Promise<
  | { ok: true; compiled: CompiledListQuery }
  | { ok: false; refused: ListReadRefused }
> {
  const built = await input.buildDefinition(now);
  if (!built.ok) {
    return built;
  }
  const compiled = compileListQuery(built.definition, input.request);
  if (!compiled.ok) {
    return compiled;
  }
  return { ok: true, compiled: compiled.compiled };
}

async function inListSnapshot<T>(
  read: () => Promise<T>,
  timeout = LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS
): Promise<T> {
  return await withDb.tx(
    () => withStatementDeadline(Date.now() + timeout, read),
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout,
    }
  );
}

async function queryRows(sql: Prisma.Sql): Promise<Record<string, unknown>[]> {
  return await withDb((db) => db.$queryRaw<Record<string, unknown>[]>(sql));
}

async function executeRaw(sql: Prisma.Sql): Promise<void> {
  await withDb((db) => db.$executeRaw(sql));
}

async function readTotal(countSql: Prisma.Sql): Promise<number> {
  const [row] = await queryRows(countSql);
  return Number(row?.total ?? 0);
}

function pageInfo(limit: number, now: Date): ListPageInfo {
  return {
    capability: LIST_PAGE_CAPABILITY,
    limit,
    now: now.toISOString(),
  };
}

function refusedWith(code: ListPageRefusal): {
  ok: false;
  refused: ListReadRefused;
} {
  return { ok: false, refused: { code, details: {} } };
}

function hasSecondaryGroup(request: ListCompileRequest): boolean {
  const { groupHeadersBy } = request;
  return (
    typeof groupHeadersBy === "object" && groupHeadersBy.secondary !== undefined
  );
}
