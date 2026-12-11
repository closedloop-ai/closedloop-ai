import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript6";

const MIGRATE_SCRIPT_PATH = fileURLToPath(
  new URL("../../scripts/migrate.ts", import.meta.url)
);

export function parseMigrateScript(): ts.SourceFile {
  return ts.createSourceFile(
    MIGRATE_SCRIPT_PATH,
    readFileSync(MIGRATE_SCRIPT_PATH, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
}
