import { pathToFileURL } from "node:url";
import { STORED_VALUES } from "@/app/stored-values/registry";
import type { StoredValue } from "@/app/stored-values/stored-value-types";

export function renderStoredValueTriggerArgs(
  values: readonly StoredValue[] = STORED_VALUES
): Map<string, string[]> {
  const byTable = new Map<
    string,
    { pair: string; org: string; specs: string[] }
  >();
  for (const value of values) {
    for (const input of value.inputs) {
      const pair = input.pairColumns.join(",");
      const org = input.orgExpr ?? "NULL";
      const entry = byTable.get(input.table) ?? { pair, org, specs: [] };
      if (entry.pair !== pair || entry.org !== org) {
        throw new Error(
          `${input.table}: entries disagree on its pair columns or organization expression`
        );
      }
      const subjects = input.subjects
        .map((subject) => `${subject.kind}=${subject.expr}`)
        .join(";");
      entry.specs.push(
        `${value.key}|${[...input.columns].sort().join(",")}|${subjects}`
      );
      byTable.set(input.table, entry);
    }
  }
  return new Map(
    [...byTable.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([table, { pair, org, specs }]) => [
        table,
        [pair, org, ...specs.sort()],
      ])
  );
}

export function renderStoredValueTriggerDdl(
  tables?: readonly string[],
  values: readonly StoredValue[] = STORED_VALUES
): string {
  const statements: string[] = [];
  for (const [table, args] of renderStoredValueTriggerArgs(values)) {
    if (tables && !tables.includes(table)) {
      continue;
    }
    const call = `EXECUTE FUNCTION "stored_value_mark"(${args.map(quoteLiteral).join(", ")})`;
    statements.push(
      ...STORED_VALUE_TRIGGER_EVENTS.map(
        ({ name, event, transition }) =>
          `CREATE OR REPLACE TRIGGER "${name}"\nAFTER ${event} ON "${table}"${transition}\nFOR EACH STATEMENT ${call};`
      )
    );
  }
  return `${statements.join("\n\n")}\n`;
}

export const STORED_VALUE_TRIGGER_EVENTS = [
  {
    name: "stored_value_mark_insert",
    event: "INSERT",
    transition: " REFERENCING NEW TABLE AS new_rows",
  },
  {
    name: "stored_value_mark_update",
    event: "UPDATE",
    transition: " REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows",
  },
  {
    name: "stored_value_mark_delete",
    event: "DELETE",
    transition: " REFERENCING OLD TABLE AS old_rows",
  },
  { name: "stored_value_mark_truncate", event: "TRUNCATE", transition: "" },
] as const;

function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const tables = process.argv.slice(2);
  process.stdout.write(
    renderStoredValueTriggerDdl(tables.length > 0 ? tables : undefined)
  );
}
