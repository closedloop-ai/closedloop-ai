import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const SOURCE = "20261105052200_iss13638_branch_list_projections";
const MIGRATION =
  "20261125141800_iss13964_drop_branch_list_projection_triggers";
const FUNCTION = "branch_list_projection_invalidate";
const CREATED_TRIGGERS = 63;
const INPUT_TABLES = 21;

const CREATE_TRIGGER_G =
  /CREATE TRIGGER "(\w+)"\s+AFTER \w+ ON "(\w+)"[^;]*EXECUTE FUNCTION "(\w+)"\(/g;
const DROP_TRIGGER_RE = /^DROP TRIGGER IF EXISTS "(\w+)" ON "(\w+)"$/;
const WHITESPACE_G = /\s+/g;
const LOCK_TIMEOUT = "SET LOCAL lock_timeout = '5s'";
const DROP_FUNCTION = `DROP FUNCTION IF EXISTS "${FUNCTION}"()`;

describe(`${MIGRATION} migration DDL`, () => {
  it("drops every trigger the ISS-13638 migration created on the function, and no other", () => {
    const created = [...migrationDdl(SOURCE).matchAll(CREATE_TRIGGER_G)];
    expect(created.map((match) => match[3])).toEqual(
      new Array(CREATED_TRIGGERS).fill(FUNCTION)
    );

    expect(droppedTriggers()).toEqual(
      created.map(([, name, table]) => `${table}.${name}`)
    );
  });

  it("drops one table's triggers per transaction, each under the lock timeout", () => {
    const transactions = statementGroups().slice(0, -1);
    expect(transactions).toHaveLength(INPUT_TABLES);
    const tables = new Set<string>();
    for (const transaction of transactions) {
      expect(transaction.at(0)).toBe("BEGIN");
      expect(transaction.at(1)).toBe(LOCK_TIMEOUT);
      expect(transaction.at(-1)).toBe("COMMIT");
      const transactionTables = new Set(
        transaction.slice(2, -1).map((statement) => parseDrop(statement).table)
      );
      expect(transactionTables.size).toBe(1);
      for (const table of transactionTables) {
        tables.add(table);
      }
    }
    expect(tables.size).toBe(INPUT_TABLES);
  });

  it("drops the function last, alone, without CASCADE", () => {
    expect(statementGroups().at(-1)).toEqual([DROP_FUNCTION]);
  });
});

function statements(): string[] {
  return migrationDdl(MIGRATION)
    .split(";")
    .map((statement) => statement.trim().replaceAll(WHITESPACE_G, " "))
    .filter(Boolean);
}

function statementGroups(): string[][] {
  const groups: string[][] = [[]];
  for (const statement of statements()) {
    groups.at(-1)?.push(statement);
    if (statement === "COMMIT") {
      groups.push([]);
    }
  }
  return groups;
}

function droppedTriggers(): string[] {
  return statements()
    .filter((statement) => statement.startsWith("DROP TRIGGER"))
    .map(parseDrop)
    .map((drop) => `${drop.table}.${drop.name}`);
}

function parseDrop(statement: string): { name: string; table: string } {
  const match = DROP_TRIGGER_RE.exec(statement);
  if (!match) {
    throw new Error(`Not a trigger drop: ${statement}`);
  }
  return { name: match[1] ?? "", table: match[2] ?? "" };
}
