import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const APP_ROOT = join(import.meta.dirname, "..");
const NEXT_CONFIG_PATH = join(APP_ROOT, "next.config.ts");
const PACKAGE_JSON_PATH = join(APP_ROOT, "package.json");
const TSCONFIG_PATH = join(APP_ROOT, "tsconfig.json");
const GENERATED_TYPES_GLOB = ".next/types/**/*.ts";

function readIgnoreBuildErrors(): boolean | undefined {
  const source = ts.createSourceFile(
    NEXT_CONFIG_PATH,
    readFileSync(NEXT_CONFIG_PATH, "utf-8"),
    ts.ScriptTarget.Latest,
    true
  );

  let found: boolean | undefined;

  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === "typescript" &&
      ts.isObjectLiteralExpression(node.right)
    ) {
      for (const property of node.right.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === "ignoreBuildErrors"
        ) {
          found = property.initializer.kind === ts.SyntaxKind.TrueKeyword;
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return found;
}

function readTsconfigInclude(): string[] {
  const tsconfig = JSON.parse(readFileSync(TSCONFIG_PATH, "utf-8")) as {
    include?: string[];
  };
  return tsconfig.include ?? [];
}

function readTypecheckScript(): string {
  const manifest = JSON.parse(readFileSync(PACKAGE_JSON_PATH, "utf-8")) as {
    scripts?: Record<string, string>;
  };
  const script = manifest.scripts?.typecheck;
  if (!script) {
    throw new Error("apps/app/package.json must define a `typecheck` script");
  }
  return script;
}

describe("route-type validation has an owner outside the build", () => {
  it("skips type-checking during `next build`", () => {
    expect(readIgnoreBuildErrors()).toBe(true);
  });

  it("generates route types before type-checking, so the validator is covered", () => {
    expect(readTypecheckScript()).toContain("next typegen");
  });

  it("keeps the generated route types in the tsc program", () => {
    expect(readTsconfigInclude()).toContain(GENERATED_TYPES_GLOB);
  });

  it("still runs tsc, and runs it after typegen", () => {
    const script = readTypecheckScript();

    expect(script).toContain("tsc --noEmit");
    expect(script.indexOf("next typegen")).toBeLessThan(
      script.indexOf("tsc --noEmit")
    );
  });
});
