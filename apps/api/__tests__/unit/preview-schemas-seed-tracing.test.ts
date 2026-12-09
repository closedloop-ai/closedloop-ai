import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const DATABASE_SCRIPTS = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "packages",
  "database",
  "scripts"
);

const TRACED_LAZY_IMPORTS = [
  {
    file: join(DATABASE_SCRIPTS, "preview-seed.ts"),
    functionName: "runPreviewSeedInProcess",
    specifier: "./seed/program",
  },
  {
    file: join(DATABASE_SCRIPTS, "seed", "program.ts"),
    functionName: "createSeedPrisma",
    specifier: "../../generated/client",
  },
] as const;

const LOAD_TIMEOUT_MS = 30_000;

function readDynamicImportArguments(
  file: string,
  functionName: string
): ts.Expression[] {
  const found: ts.Expression[] = [];

  const collect = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      found.push(...node.arguments);
    }
    ts.forEachChild(node, collect);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === functionName) {
      collect(node);
      return;
    }
    ts.forEachChild(node, visit);
  };

  visit(
    ts.createSourceFile(
      file,
      readFileSync(file, "utf-8"),
      ts.ScriptTarget.Latest,
      true
    )
  );
  return found;
}

describe("preview schema seed route bundling", () => {
  it.each(TRACED_LAZY_IMPORTS)(
    "reaches $specifier through a statically traceable specifier",
    ({ file, functionName, specifier }) => {
      const args = readDynamicImportArguments(file, functionName);

      expect(args).toHaveLength(1);
      const [argument] = args;
      expect(ts.isStringLiteralLike(argument)).toBe(true);
      expect(ts.isStringLiteralLike(argument) && argument.text).toBe(specifier);
    }
  );

  it(
    "loads the seed program those specifiers resolve to",
    async () => {
      const program = await import("@repo/database/scripts/seed/program");

      expect(typeof program.runSeedProgram).toBe("function");
    },
    LOAD_TIMEOUT_MS
  );
});
