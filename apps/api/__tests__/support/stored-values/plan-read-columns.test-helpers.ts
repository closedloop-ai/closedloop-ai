import { Prisma, withDb } from "@repo/database";

export function readPlanReadColumns(
  derivation: Prisma.Sql
): Promise<Map<string, Set<string>>> {
  return withDb(async (db) => {
    const [explained] = await db.$queryRaw<{ "QUERY PLAN": PlanRoot[] }[]>(
      Prisma.sql`EXPLAIN (VERBOSE, FORMAT JSON) ${derivation}`
    );
    const root = explained?.["QUERY PLAN"][0]?.Plan;
    if (!root) {
      throw new Error("EXPLAIN returned no plan");
    }
    const scans: PlanScan[] = [];
    const expressions: string[] = [];
    collectPlan(root, true, scans, expressions);
    const tables = [...new Set(scans.map((scan) => scan.relation))];
    const tableColumns = await readTableColumns(db, tables);
    const read = new Map<string, Set<string>>(
      tables.map((table) => [table, new Set<string>()])
    );
    const relationByAlias = new Map(
      scans.map((scan) => [scan.alias, scan.relation])
    );
    for (const expression of expressions) {
      for (const match of expression.matchAll(QUALIFIED_COLUMN)) {
        const relation = relationByAlias.get(match[1] ?? "");
        const column = match[2] ?? "";
        if (relation && tableColumns.get(relation)?.has(column)) {
          read.get(relation)?.add(column);
        }
      }
    }
    const indexes = [
      ...new Set(scans.flatMap((scan) => (scan.index ? [scan.index] : []))),
    ];
    const predicates = await db.$queryRaw<
      { relation: string; predicate: string }[]
    >`
      SELECT tbl.relname AS relation, pg_get_expr(i.indpred, i.indrelid) AS predicate
      FROM pg_index i
      INNER JOIN pg_class idx ON idx.oid = i.indexrelid
      INNER JOIN pg_class tbl ON tbl.oid = i.indrelid
      WHERE idx.relname = ANY (${indexes}) AND i.indpred IS NOT NULL
    `;
    for (const { relation, predicate } of predicates) {
      for (const match of predicate.matchAll(IDENTIFIER)) {
        const column = match[1] ?? "";
        if (tableColumns.get(relation)?.has(column)) {
          read.get(relation)?.add(column);
        }
      }
    }
    return read;
  });
}

type PlanNode = Record<string, unknown> & { Plans?: PlanNode[] };
type PlanRoot = { Plan: PlanNode };
type PlanScan = { relation: string; alias: string; index?: string };

const EXPRESSION_KEYS = [
  "Filter",
  "Index Cond",
  "Recheck Cond",
  "Hash Cond",
  "Merge Cond",
  "Join Filter",
  "One-Time Filter",
  "Sort Key",
  "Group Key",
  "Cache Key",
  "Presorted Key",
] as const;

function collectPlan(
  node: PlanNode,
  isRoot: boolean,
  scans: PlanScan[],
  expressions: string[]
) {
  const relation = node["Relation Name"];
  const isScan = typeof relation === "string";
  if (isScan) {
    scans.push({
      relation,
      alias: String(node.Alias),
      index:
        typeof node["Index Name"] === "string" ? node["Index Name"] : undefined,
    });
  }
  const headsSubquery =
    isRoot ||
    node["Parent Relationship"] === "SubPlan" ||
    node["Parent Relationship"] === "InitPlan" ||
    node["Parent Relationship"] === "Member";
  if ((!isScan || headsSubquery) && Array.isArray(node.Output)) {
    expressions.push(...node.Output.map(String));
  }
  for (const key of EXPRESSION_KEYS) {
    const value = node[key];
    if (Array.isArray(value)) {
      expressions.push(...value.map(String));
    } else if (typeof value === "string") {
      expressions.push(value);
    }
  }
  for (const child of node.Plans ?? []) {
    collectPlan(child, false, scans, expressions);
  }
}

async function readTableColumns(
  db: { $queryRaw: <T>(query: Prisma.Sql) => Promise<T> },
  tables: readonly string[]
): Promise<Map<string, Set<string>>> {
  const rows = await db.$queryRaw<{ relation: string; column: string }[]>(
    Prisma.sql`
      SELECT table_name AS relation, column_name AS column
      FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ANY (${[...tables]})
    `
  );
  const byTable = new Map<string, Set<string>>();
  for (const row of rows) {
    const columns = byTable.get(row.relation) ?? new Set<string>();
    columns.add(row.column);
    byTable.set(row.relation, columns);
  }
  return byTable;
}

const QUALIFIED_COLUMN = /"?([a-z_][a-z0-9_]*)"?\."?([a-z_][a-z0-9_]*)"?/g;
const IDENTIFIER = /\b([a-z_][a-z0-9_]*)\b/g;
