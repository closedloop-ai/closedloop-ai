import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const NEXT_CONFIG_PATH = join(
  import.meta.dirname,
  "..",
  "..",
  "next.config.ts"
);
const ENSURE_ROUTE_KEY = "/preview-schemas/ensure";

function parseNextConfig(): ts.SourceFile {
  return ts.createSourceFile(
    NEXT_CONFIG_PATH,
    readFileSync(NEXT_CONFIG_PATH, "utf-8"),
    ts.ScriptTarget.Latest,
    true
  );
}

function findAssignedExpression(
  source: ts.SourceFile,
  property: string
): ts.Expression | undefined {
  let found: ts.Expression | undefined;

  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      node.left.name.text === property
    ) {
      found = node.right;
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return found;
}

function readEnsureRouteIncludes(): string[] {
  const assigned = findAssignedExpression(
    parseNextConfig(),
    "outputFileTracingIncludes"
  );
  if (!(assigned && ts.isObjectLiteralExpression(assigned))) {
    return [];
  }

  for (const property of assigned.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isStringLiteral(property.name) &&
      property.name.text === ENSURE_ROUTE_KEY &&
      ts.isArrayLiteralExpression(property.initializer)
    ) {
      return property.initializer.elements
        .filter((element) => ts.isStringLiteral(element))
        .map((element) => element.text);
    }
  }
  return [];
}

function readTracingRootSegments(): string[] {
  const assigned = findAssignedExpression(
    parseNextConfig(),
    "outputFileTracingRoot"
  );
  if (!(assigned && ts.isCallExpression(assigned))) {
    return [];
  }
  return assigned.arguments
    .filter((argument) => ts.isStringLiteral(argument))
    .map((argument) => argument.text);
}

function readImportedNames(): string[] {
  const names: string[] = [];
  for (const statement of parseNextConfig().statements) {
    const bindings =
      ts.isImportDeclaration(statement) &&
      statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      names.push(...bindings.elements.map((element) => element.name.text));
    }
  }
  return names;
}

function readEnsureRouteSpreadCalls(): string[] {
  const assigned = findAssignedExpression(
    parseNextConfig(),
    "outputFileTracingIncludes"
  );
  if (!(assigned && ts.isObjectLiteralExpression(assigned))) {
    return [];
  }

  const names: string[] = [];
  for (const property of assigned.properties) {
    if (
      !(
        ts.isPropertyAssignment(property) &&
        ts.isStringLiteral(property.name) &&
        property.name.text === ENSURE_ROUTE_KEY &&
        ts.isArrayLiteralExpression(property.initializer)
      )
    ) {
      continue;
    }
    for (const element of property.initializer.elements) {
      if (
        ts.isSpreadElement(element) &&
        ts.isCallExpression(element.expression) &&
        ts.isIdentifier(element.expression.expression)
      ) {
        names.push(element.expression.expression.text);
      }
    }
  }
  return names;
}

describe("the ensure route's spawned Prisma CLI is traced into its bundle", () => {
  it("collects from the monorepo root, two levels above apps/api", () => {
    expect(readTracingRootSegments()).toEqual(["..", ".."]);
  });

  it("writes the globs relative to apps/api, not to the tracing root", () => {
    const includes = readEnsureRouteIncludes();
    const outsideApp = includes.filter((glob) =>
      glob.includes("packages/database")
    );

    expect(outsideApp.length).toBeGreaterThan(0);
    for (const glob of outsideApp) {
      expect(glob.startsWith("../../")).toBe(true);
    }
  });

  it("carries the migrations, schema and dependency-free runtime config", () => {
    const includes = readEnsureRouteIncludes();

    expect(includes).toContain("../../packages/database/prisma/schema.prisma");
    expect(includes).toContain("../../packages/database/prisma/migrations/**");
    expect(includes).toContain("../../packages/database/prisma-runtime/**");
  });

  it("computes the CLI's dependency closure and no longer carries the bin shim", () => {
    const includes = readEnsureRouteIncludes();

    expect(readEnsureRouteSpreadCalls()).toContain("prismaCliTracingIncludes");

    expect(includes).not.toContain("node_modules/.bin/prisma");
  });

  it("imports every helper it spreads into the include list", () => {
    const imported = readImportedNames();

    for (const name of readEnsureRouteSpreadCalls()) {
      expect(imported).toContain(name);
    }
  });

  it("scopes the CLI's ~204 MB closure to the ensure route alone", () => {
    const assigned = findAssignedExpression(
      parseNextConfig(),
      "outputFileTracingIncludes"
    );
    const keys =
      assigned && ts.isObjectLiteralExpression(assigned)
        ? assigned.properties
            .filter((property) => ts.isPropertyAssignment(property))
            .map((property) =>
              ts.isStringLiteral(property.name) ? property.name.text : null
            )
        : [];

    expect(keys).toEqual([ENSURE_ROUTE_KEY]);
  });
});
