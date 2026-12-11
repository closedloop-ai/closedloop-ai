import { Prisma, withDb } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { observeStatements } from "@/__tests__/support/db-statement-observer";
import { readPlanReadColumns } from "@/__tests__/support/stored-values/plan-read-columns.test-helpers";
import { STORED_VALUES } from "@/app/stored-values/registry";
import type { StoredValue } from "@/app/stored-values/stored-value-types";
import { resolvedTargetsSql } from "@/app/stored-values/subject-resolvers";
import { drainUntilQuiescent } from "./drain-until-quiescent";
import { oracleJoinStoredSql, type StoredValueOracleSql } from "./render-audit";

export type StoredValueContract = {
  value: StoredValue;
  oracleSql: StoredValueOracleSql;
  seedFixture(): Promise<string>;
  writerKinds: readonly StoredValueWriterKind[];
};
export type StoredValueWriterKind = {
  name: string;
  arrange(): Promise<ArrangedWrite>;
};

export type ArrangedWrite = {
  organizationId: string;
  otherOrganizationIds?: readonly string[];
  write(): Promise<void>;
  marked: readonly string[];
  expected: Readonly<Record<string, readonly unknown[]>>;
};

export function describeStoredValueContract(
  contract: StoredValueContract,
  afterEachCase: () => Promise<void>
): void {
  const { value } = contract;
  describe(`stored value contract: ${value.key}`, () => {
    describe("seeded", () => {
      let organizationId: string;

      beforeEach(async () => {
        organizationId = await contract.seedFixture();
      });
      afterEach(afterEachCase);

      describe("and drained", () => {
        beforeEach(async () => {
          await drainUntilQuiescent();
        });

        it("settles every Branch to the oracle on a non-trivial fixture", async () => {
          const { stored, oracle } = await readParity(contract, organizationId);
          expect(stored).toEqual(oracle);
          expect(
            new Set(oracle.map((row) => JSON.stringify(row.slice(1)))).size
          ).toBeGreaterThanOrEqual(2);
        });

        it("resolves a mark for a deleted subject row to no target, and settles with nothing queued", async () => {
          for (const input of value.inputs) {
            for (const subject of input.subjects) {
              await withDb((db) =>
                db.$executeRaw(Prisma.sql`
                  INSERT INTO stored_value_marks (value_key, subject_kind, subject_key, organization_id)
                  VALUES (${value.key}, ${subject.kind}, gen_random_uuid()::text, ${organizationId}::uuid)
                `)
              );
            }
          }
          expect(await pendingMarkTargets(value)).toEqual([]);
          await drainUntilQuiescent();
          const [queued] = await withDb((db) =>
            db.$queryRaw<{ count: number }[]>(Prisma.sql`
              SELECT count(*)::int AS count FROM stored_value_queue
              WHERE organization_id = ${organizationId}::uuid
            `)
          );
          expect(queued?.count).toBe(0);
        });
      });

      it("runs one recompute statement per batch", async () => {
        const { result: passes, statements } = await observeStatements(() =>
          drainUntilQuiescent()
        );
        const batches = passes.reduce((sum, pass) => sum + pass.batches, 0);
        expect(batches).toBeGreaterThan(0);
        expect(
          statements.filter((statement) =>
            RECOMPUTE_STATEMENT(value).test(statement.sql)
          )
        ).toHaveLength(batches);
      });
    });

    it.each(contract.writerKinds.map((kind) => [kind.name, kind] as const))(
      "writer kind %s marks before any drain, settles to the oracle, holds the literal",
      async (_name, kind) => {
        const arranged = await kind.arrange();
        await drainUntilQuiescent();
        await arranged.write();
        const marks = await readMarks(arranged.organizationId);
        expect(await pendingMarkTargets(value)).toEqual(
          [...arranged.marked].sort()
        );
        const fanOut = observedFanOut(value, marks);
        expect(fanOut.observed.length).toBeGreaterThan(0);
        expect(fanOut.undeclared).toEqual([]);
        await drainUntilQuiescent();
        const stored: unknown[][] = [];
        for (const organizationId of [
          arranged.organizationId,
          ...(arranged.otherOrganizationIds ?? []),
        ]) {
          const parity = await readParity(contract, organizationId);
          expect(parity.stored).toEqual(parity.oracle);
          stored.push(...parity.stored);
        }
        for (const [target, row] of Object.entries(arranged.expected)) {
          expect(stored.find((candidate) => candidate[0] === target)).toEqual([
            target,
            ...row,
          ]);
        }
        await afterEachCase();
      }
    );

    it("input coverage: recompute and oracle read the same columns, all marked", async () => {
      const sampleOrganization = "00000000-0000-7000-8000-000000000001";
      const sampleIds = ["00000000-0000-7000-8000-000000000002"];
      const recomputeReads = await readPlanReadColumns(
        value.recomputeSql(sampleOrganization, sampleIds)
      );
      const oracleReads = await readPlanReadColumns(
        contract.oracleSql(sampleOrganization, sampleIds)
      );
      expect(asSortedRecord(recomputeReads)).toEqual(
        asSortedRecord(oracleReads)
      );
      expect(recomputeReads.size).toBeGreaterThan(0);
      const installed = await readInstalledMarkTriggers();
      for (const [table, columns] of [...recomputeReads, ...oracleReads]) {
        const marked = installed.get(table)?.specs.get(value.key);
        expect(marked, `${table} has no ${value.key} trigger`).toBeDefined();
        expect(
          [...columns].filter((column) => !marked?.includes(column)),
          `${table} reads columns no trigger marks`
        ).toEqual([]);
      }
    });
  });
}

export function entriesWithoutAContract(
  contracts: readonly StoredValueContract[]
): string[] {
  const covered = new Set(contracts.map((contract) => contract.value.key));
  return STORED_VALUES.map((value) => value.key).filter(
    (key) => !covered.has(key)
  );
}

export type InstalledMarkTriggers = Map<
  string,
  { events: string[]; args: string[]; specs: Map<string, string[]> }
>;

export async function readInstalledMarkTriggers(): Promise<InstalledMarkTriggers> {
  const rows = await withDb(
    (db) =>
      db.$queryRaw<{ relation: string; event: string; args: string }[]>`
      SELECT tbl.relname AS relation,
             CASE WHEN t.tgtype & 4 <> 0 THEN 'INSERT'
                  WHEN t.tgtype & 8 <> 0 THEN 'DELETE'
                  WHEN t.tgtype & 16 <> 0 THEN 'UPDATE'
                  ELSE 'TRUNCATE' END AS event,
             encode(t.tgargs, 'escape') AS args
      FROM pg_trigger t
      INNER JOIN pg_class tbl ON tbl.oid = t.tgrelid
      INNER JOIN pg_proc fn ON fn.oid = t.tgfoid
      WHERE NOT t.tgisinternal AND fn.proname = 'stored_value_mark'
    `
  );
  const byTable: InstalledMarkTriggers = new Map();
  for (const row of rows) {
    const args = row.args.split(String.raw`\000`).slice(0, -1);
    const entry = byTable.get(row.relation) ?? {
      events: [],
      args,
      specs: new Map(
        args.slice(2).map((spec) => {
          const [key = "", columns = ""] = spec.split("|");
          return [key, columns.split(",")];
        })
      ),
    };
    entry.events.push(row.event);
    entry.events.sort();
    byTable.set(row.relation, entry);
  }
  return byTable;
}

export async function readParity(
  contract: StoredValueContract,
  organizationId: string
): Promise<{ stored: unknown[][]; oracle: unknown[][] }> {
  const { value } = contract;
  const columns = Prisma.raw(
    value.columns.map((column) => `stored."${column}"`).join(", ")
  );
  const [stored, oracle] = await withDb((db) =>
    Promise.all([
      db.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT oracle.target_id, ${columns}
        ${oracleJoinStoredSql(value, contract.oracleSql(organizationId))}
        ORDER BY oracle.target_id
      `),
      db.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT * FROM (${contract.oracleSql(organizationId)}) oracle
        ORDER BY oracle.target_id
      `),
    ])
  );
  const toRows = (rows: Record<string, unknown>[]) =>
    rows.map((row) => [
      row.target_id,
      ...value.columns.map((column) => row[column]),
    ]);
  return { stored: toRows(stored), oracle: toRows(oracle) };
}

async function readMarks(
  organizationId: string
): Promise<{ valueKey: string; subjectKind: string }[]> {
  return await withDb((db) =>
    db.$queryRaw<{ valueKey: string; subjectKind: string }[]>(Prisma.sql`
      SELECT value_key AS "valueKey", subject_kind AS "subjectKind"
      FROM stored_value_marks
      WHERE organization_id = ${organizationId}::uuid OR organization_id IS NULL
    `)
  );
}

function observedFanOut(
  value: StoredValue,
  marks: readonly { valueKey: string; subjectKind: string }[]
): { observed: string[]; undeclared: string[] } {
  const declared = new Set(
    value.inputs.flatMap((input) =>
      input.subjects.map((subject) => subject.kind as string)
    )
  );
  const observed = marks
    .filter((mark) => mark.valueKey === value.key)
    .map((mark) => mark.subjectKind);
  return {
    observed,
    undeclared: observed.filter((kind) => !declared.has(kind)),
  };
}

export async function pendingMarkTargets(
  value: StoredValue
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ target: string }[]>(Prisma.sql`
      WITH subjects AS MATERIALIZED (
        SELECT value_key, subject_kind, subject_key, min(marked_at) AS marked_at
        FROM stored_value_marks
        WHERE value_key = ${value.key}
        GROUP BY value_key, subject_kind, subject_key
      )
      SELECT DISTINCT resolved.target_key AS target
      FROM (${resolvedTargetsSql()}) resolved
    `)
  );
  return rows.map((row) => row.target).sort();
}

function asSortedRecord(
  read: Map<string, Set<string>>
): Record<string, string[]> {
  return Object.fromEntries(
    [...read.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([table, columns]) => [table, [...columns].sort()])
  );
}

export function arranged(
  world: { organizationId: string },
  write: () => Promise<unknown>,
  marked: readonly string[],
  expected: Record<string, readonly unknown[]>,
  otherOrganizationIds?: readonly string[]
): ArrangedWrite {
  return {
    organizationId: world.organizationId,
    otherOrganizationIds,
    write: async () => {
      await write();
    },
    marked,
    expected,
  };
}

const RECOMPUTE_STATEMENT = (value: StoredValue) =>
  new RegExp(String.raw`UPDATE\s+"${value.target.table}"\s+t\s+SET`);

export async function readStoredRows(
  organizationIds: readonly string[],
  value: StoredValue
): Promise<Map<string, unknown[]>> {
  const { columns } = value;
  const rows = await withDb((db) =>
    db.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT artifact_id::text AS id, ${Prisma.raw(columns.map((column) => `"${column}"`).join(", "))}
      FROM branch_detail
      WHERE organization_id = ANY (${[...organizationIds]}::uuid[])
    `)
  );
  return new Map(
    rows.map((stored) => [
      String(stored.id),
      columns.map((column) => stored[column]),
    ])
  );
}
