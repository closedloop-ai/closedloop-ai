import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const ORACLE_DIR = import.meta.dirname;
const APP_DIR = resolve(ORACLE_DIR, "../../../../app");
const APP_ALIAS_PREFIX = "@/app/";

function appImportsOf(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest);
  const specifiers = source.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
    statement.moduleSpecifier &&
    ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : []
  );
  return specifiers.filter(
    (specifier) =>
      specifier.startsWith(APP_ALIAS_PREFIX) ||
      (specifier.startsWith(".") &&
        resolve(ORACLE_DIR, specifier).startsWith(APP_DIR))
  );
}

describe("derived-branch-oracle import gate (ISS-13964 AC-024)", () => {
  it("imports nothing from apps/api/app", () => {
    const files = readdirSync(ORACLE_DIR).filter((name) =>
      name.endsWith(".ts")
    );
    expect(files.length).toBeGreaterThan(1);
    const offending = files.flatMap((name) =>
      appImportsOf(name, readFileSync(join(ORACLE_DIR, name), "utf8")).map(
        (specifier) => `${name}: ${specifier}`
      )
    );
    expect(offending).toEqual([]);
  });

  it("catches an app import, aliased or relative", () => {
    expect(
      appImportsOf(
        "probe.ts",
        'import { x } from "@/app/branches/branch-contribution-sql";\nexport { y } from "../../../../app/stored-values/registry";\nimport { z } from "@repo/database";'
      )
    ).toEqual([
      "@/app/branches/branch-contribution-sql",
      "../../../../app/stored-values/registry",
    ]);
  });
});
