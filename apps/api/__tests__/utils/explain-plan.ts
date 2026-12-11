import { Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { withRolledBackFixtureTransaction } from "@/__tests__/utils/fixture-db";

export type PlanNode = {
  "Node Type": string;
  "Parent Relationship"?: string;
  "Relation Name"?: string;
  Alias?: string;
  "CTE Name"?: string;
  "Index Name"?: string;
  "Actual Loops"?: number;

  "Actual Rows"?: number;
  "Rows Removed by Filter"?: number;
  Plans?: PlanNode[];
};

const planNodeSchema: z.ZodType<PlanNode> = z.lazy(() =>
  z.object({
    "Node Type": z.string(),
    "Parent Relationship": z.string().optional(),
    "Relation Name": z.string().optional(),
    Alias: z.string().optional(),
    "CTE Name": z.string().optional(),
    "Index Name": z.string().optional(),
    "Actual Loops": z.number().optional(),
    "Actual Rows": z.number().optional(),
    "Rows Removed by Filter": z.number().optional(),
    Plans: z.array(planNodeSchema).optional(),
  })
);

const explainRowsSchema = z
  .array(
    z.object({ "QUERY PLAN": z.array(z.object({ Plan: planNodeSchema })) })
  )
  .length(1);

function rootPlan(rows: unknown): PlanNode {
  const [row] = explainRowsSchema.parse(rows);
  const [explained] = row?.["QUERY PLAN"] ?? [];
  if (!explained) {
    throw new Error("EXPLAIN returned no plan");
  }
  return explained.Plan;
}

export async function explainAnalyze(sql: Prisma.Sql): Promise<PlanNode> {
  const rows = await withDb((db) =>
    db.$queryRaw<unknown>(Prisma.sql`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`)
  );
  return rootPlan(rows);
}

export function explainAnalyzeIndexPathsAfter(
  setup: readonly Prisma.Sql[],
  sql: Prisma.Sql
): Promise<PlanNode> {
  return withRolledBackFixtureTransaction(
    "the analyzed plan after uncommitted setup",
    async (client) => {
      await client.$executeRawUnsafe("SET LOCAL enable_seqscan = off");
      await client.$executeRawUnsafe("SET LOCAL enable_bitmapscan = off");
      for (const statement of setup) {
        await client.$executeRawUnsafe(statement.text, ...statement.values);
      }
      return rootPlan(
        await client.$queryRawUnsafe<unknown>(
          `EXPLAIN (ANALYZE, FORMAT JSON) ${sql.text}`,
          ...sql.values
        )
      );
    }
  );
}

export function relationScans(
  node: PlanNode,
  relation: string,
  alias?: string
): PlanNode[] {
  const own =
    node["Relation Name"] === relation &&
    (alias === undefined || node.Alias === alias)
      ? [node]
      : [];
  return [
    ...own,
    ...(node.Plans ?? []).flatMap((child) =>
      relationScans(child, relation, alias)
    ),
  ];
}

export function relationLoops(
  node: PlanNode,
  relation: string,
  alias?: string
): number[] {
  return relationScans(node, relation, alias).map((scan) => {
    const loops = scan["Actual Loops"];
    if (loops === undefined) {
      throw new Error(`relationLoops: ${relation} was not EXPLAIN ANALYZEd`);
    }
    return loops;
  });
}

export function subqueryRunLoops(
  node: PlanNode,
  relation: string,
  enclosingLoops?: number
): number[] {
  const isSubquery =
    node["Parent Relationship"] === "SubPlan" ||
    node["Parent Relationship"] === "InitPlan";
  const loops = isSubquery ? requireLoops(node, relation) : enclosingLoops;
  const own =
    node["Relation Name"] === relation
      ? [loops ?? requireLoops(node, relation)]
      : [];
  return [
    ...own,
    ...(node.Plans ?? []).flatMap((child) =>
      subqueryRunLoops(child, relation, loops)
    ),
  ];
}

function requireLoops(node: PlanNode, relation: string): number {
  const loops = node["Actual Loops"];
  if (loops === undefined) {
    throw new Error(`subqueryRunLoops: ${relation} was not EXPLAIN ANALYZEd`);
  }
  return loops;
}

export function cteScanLoops(node: PlanNode, cteName: string): number[] {
  const isScan =
    node["Node Type"] === "CTE Scan" && node["CTE Name"] === cteName;
  if (isScan && node["Actual Loops"] === undefined) {
    throw new Error(`cteScanLoops: ${cteName} was not EXPLAIN ANALYZEd`);
  }
  const own = isScan ? [node["Actual Loops"] ?? 0] : [];
  return [
    ...own,
    ...(node.Plans ?? []).flatMap((child) => cteScanLoops(child, cteName)),
  ];
}

export async function explainAnalyzeStatement(statement: {
  sql: string;
  values: readonly unknown[];
}): Promise<PlanNode> {
  const rows = await withDb((db) =>
    db.$queryRawUnsafe<unknown>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.sql}`,
      ...statement.values
    )
  );
  return rootPlan(rows);
}

export function explainAnalyzeRolledBackStatement(statement: {
  sql: string;
  values: readonly unknown[];
}): Promise<PlanNode> {
  return withRolledBackFixtureTransaction(
    "the analyzed plan of a write, rolled back",
    async (client) =>
      rootPlan(
        await client.$queryRawUnsafe<unknown>(
          `EXPLAIN (ANALYZE, FORMAT JSON) ${statement.sql}`,
          ...statement.values
        )
      )
  );
}
