import { withDb } from "@repo/database";
import { requireNonEmptyPlan } from "@repo/database/__tests__/test-helpers/explain-plan";
import type { ObservedStatement } from "@/__tests__/support/db-statement-observer";
import { withRolledBackFixtureTransaction } from "@/__tests__/utils/fixture-db";

type RawClient = {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export const IndexDependentPolicy = {
  DropForeignKeys: "drop-foreign-keys",
  KeepDependentIndexes: "keep-dependent-indexes",
} as const;
export type IndexDependentPolicy =
  (typeof IndexDependentPolicy)[keyof typeof IndexDependentPolicy];

export type LeadingIndexRemoval = {
  table: string;
  leadingColumn: string;
  dependents: IndexDependentPolicy;
};

export function explainCapturedStatement(
  statement: ObservedStatement,
  description: string
): Promise<string> {
  return withDb((db) => explainOn(db, statement, description));
}

export function explainWithoutLeadingIndexes(
  statements: readonly ObservedStatement[],
  removal: LeadingIndexRemoval,
  description: string
): Promise<string[]> {
  return withRolledBackFixtureTransaction(
    `the ${removal.table} leading-${removal.leadingColumn} index counterfactual`,
    async (client) => {
      const indexes = await findLeadingIndexes(client, removal);
      if (indexes.length === 0) {
        throw new Error(
          `No index on ${removal.table} leading with ${removal.leadingColumn} was found to drop, so this counterfactual would prove nothing.`
        );
      }
      if (removal.dependents === IndexDependentPolicy.DropForeignKeys) {
        await dropDependentForeignKeys(client, indexes);
      }
      for (const index of indexes) {
        await client.$executeRawUnsafe(`DROP INDEX "${index}"`);
      }
      const plans: string[] = [];
      for (const statement of statements) {
        plans.push(await explainOn(client, statement, description));
      }
      return plans;
    }
  );
}

async function explainOn(
  client: RawClient,
  statement: ObservedStatement,
  description: string
): Promise<string> {
  const rows = await client.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (ANALYZE, BUFFERS) ${statement.sql}`,
    ...statement.values
  );
  return requireNonEmptyPlan(
    rows.map((row) => Object.values(row)[0]).join("\n"),
    description
  );
}

async function findLeadingIndexes(
  client: RawClient,
  removal: LeadingIndexRemoval
): Promise<string[]> {
  const keepDependents =
    removal.dependents === IndexDependentPolicy.KeepDependentIndexes;
  const rows = await client.$queryRawUnsafe<{ indexname: string }[]>(
    `SELECT i.indexname
       FROM pg_indexes i
      WHERE i.tablename = $1
        AND i.indexdef LIKE '%(' || $2 || '%'
        AND (NOT $3::boolean OR NOT EXISTS (
          SELECT 1
            FROM pg_depend d
            JOIN pg_class ic ON ic.oid = d.refobjid
           WHERE ic.relname = i.indexname AND d.deptype = 'n'
        ))`,
    removal.table,
    removal.leadingColumn,
    keepDependents
  );
  return rows.map((row) => row.indexname);
}

async function dropDependentForeignKeys(
  client: RawClient,
  indexes: readonly string[]
): Promise<void> {
  const dependents = await client.$queryRawUnsafe<
    { conname: string; tablename: string }[]
  >(
    `SELECT con.conname, child.relname AS tablename
       FROM pg_constraint con
       JOIN pg_class child ON child.oid = con.conrelid
       JOIN pg_class idx ON idx.oid = con.conindid
      WHERE con.contype = 'f' AND idx.relname = ANY($1::text[])`,
    [...indexes]
  );
  for (const dependent of dependents) {
    await client.$executeRawUnsafe(
      `ALTER TABLE "${dependent.tablename}" DROP CONSTRAINT "${dependent.conname}"`
    );
  }
}

export function explainWithoutIndex(
  statements: readonly ObservedStatement[],
  indexName: string,
  description: string
): Promise<string[]> {
  return withRolledBackFixtureTransaction(
    `the ${indexName} counterfactual`,
    async (client) => {
      await client.$executeRawUnsafe(`DROP INDEX "${indexName}"`);
      const plans: string[] = [];
      for (const statement of statements) {
        plans.push(await explainOn(client, statement, description));
      }
      return plans;
    }
  );
}
