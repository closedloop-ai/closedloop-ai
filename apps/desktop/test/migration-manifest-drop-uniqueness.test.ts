import assert from "node:assert/strict";
import { test } from "vitest";
import { MIGRATIONS } from "../src/main/database/migration/migrations-manifest.js";

const ALTER_TABLE_DROP_RE =
  /ALTER\s+TABLE\s+"?(\w+)"?\s+DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"?(\w+)"?/gi;
const LINE_COMMENT_RE = /--[^\n]*/g;

function droppedPairs(): {
  table: string;
  column: string;
  migration: string;
}[] {
  const pairs: { table: string; column: string; migration: string }[] = [];
  for (const migration of MIGRATIONS) {
    const sql = migration.sql.replace(LINE_COMMENT_RE, "");
    for (const match of sql.matchAll(ALTER_TABLE_DROP_RE)) {
      pairs.push({
        table: match[1],
        column: match[2],
        migration: migration.name,
      });
    }
  }
  return pairs;
}

test("no two migrations drop the same column name from different tables", () => {
  const tablesByColumn = new Map<string, Map<string, string>>();
  for (const pair of droppedPairs()) {
    const tables = tablesByColumn.get(pair.column) ?? new Map<string, string>();
    tables.set(pair.table, pair.migration);
    tablesByColumn.set(pair.column, tables);
  }
  const ambiguous = [...tablesByColumn.entries()]
    .filter(([, tables]) => tables.size > 1)
    .map(
      ([column, tables]) =>
        `${column} dropped from ${[...tables.entries()]
          .map(([table, migration]) => `${table} (${migration})`)
          .join(" and ")}`
    );
  assert.deepEqual(
    ambiguous,
    [],
    `the runner's column-name heal cannot disambiguate these: ${ambiguous.join("; ")}`
  );
});

test("the manifest actually contains DROP COLUMN statements to constrain", () => {
  assert.ok(
    droppedPairs().length > 0,
    "parsed zero DROP COLUMN pairs — the pattern no longer matches the manifest"
  );
});
