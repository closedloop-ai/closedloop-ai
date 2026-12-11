import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const APP_ROOT = resolve(import.meta.dirname, "../../../../../..");
const GRID_MODULE = "product-grid-table-v2";
const HELPER = "artifactListColumnProps";
const REGISTRY = "ARTIFACT_LIST_GRID_CAPABILITIES";
const COLUMN_PROPS = columnPropNames();
const ARTIFACT_LIST_ROOTS = [
  {
    dir: "shared/components/generic-artifact-surface/preview/components",
    include: /^artifact-list-.*\.tsx$/,
  },
  { dir: "projects/components", include: /^project-artifact-.*\.tsx$/ },
];
const TEST_OR_STORY = /\.(test|stories)\.tsx$/;
const CONTRACT = `${REGISTRY}.columns must resolve to ${HELPER}, and the one shared ProductGridTableV2 mount must pass every column port from that owner. A second mount or a missing port can make flat and tree capabilities diverge (ISS-13431).`;

function columnPropNames(sourceText?: string): string[] {
  const path = join(
    APP_ROOT,
    "shared/components/generic-artifact-surface/preview/components/artifact-list-column-props.tsx"
  );
  const source = ts.createSourceFile(
    path,
    sourceText ?? readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const owner = source.statements.find(
    (statement) =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === HELPER
  );
  if (!(owner && ts.isFunctionDeclaration(owner) && owner.body)) {
    throw new Error(`Expected ${HELPER} definition`);
  }
  const returned = owner.body.statements.find(ts.isReturnStatement);
  if (
    !(returned?.expression && ts.isObjectLiteralExpression(returned.expression))
  ) {
    throw new Error(`Expected ${HELPER} to return one object literal`);
  }
  return returned.expression.properties.map((property) => {
    if (!ts.isPropertyAssignment(property)) {
      throw new Error(`Expected a named ${HELPER} column port`);
    }
    return property.name.getText(source);
  });
}

function artifactListModules(): string[] {
  return ARTIFACT_LIST_ROOTS.flatMap(({ dir, include }) =>
    readdirSync(join(APP_ROOT, dir))
      .filter((name) => include.test(name) && !TEST_OR_STORY.test(name))
      .map((name) => join(APP_ROOT, dir, name))
  );
}

function gridLocalNames(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.endsWith(GRID_MODULE) &&
      statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings)
    ) {
      for (const element of statement.importClause.namedBindings.elements) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

function constInitializers(source: ts.SourceFile): Map<string, ts.Expression> {
  const initializers = new Map<string, ts.Expression>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isVariableDeclarationList(node.parent) &&
      node.parent.getFirstToken(source)?.kind === ts.SyntaxKind.ConstKeyword
    ) {
      initializers.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return initializers;
}

function usesSharedColumnOwner(
  attributes: ts.JsxAttributes,
  source: ts.SourceFile,
  expectedProps: readonly string[] = COLUMN_PROPS
): boolean {
  const initializers = constInitializers(source);
  const initializer = initializers.get("columnProps");
  if (
    !(
      initializer &&
      ts.isCallExpression(initializer) &&
      ts.isPropertyAccessExpression(initializer.expression)
    ) ||
    initializer.expression.name.text !== "columns" ||
    !ts.isIdentifier(initializer.expression.expression) ||
    initializer.expression.expression.text !== REGISTRY
  ) {
    return false;
  }
  return expectedProps.every((name) =>
    attributes.properties.some((property) => {
      if (
        !(
          ts.isJsxAttribute(property) &&
          property.name.getText(source) === name &&
          property.initializer &&
          ts.isJsxExpression(property.initializer)
        )
      ) {
        return false;
      }
      const value = property.initializer.expression?.getText(source);
      return value === `columnProps.${name}`;
    })
  );
}

function registryOwnsColumnHelper(): boolean {
  const path = join(
    APP_ROOT,
    "shared/components/generic-artifact-surface/preview/components/artifact-list-grid-capabilities.tsx"
  );
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const initializer = constInitializers(source).get(REGISTRY);
  const object =
    initializer && ts.isAsExpression(initializer)
      ? initializer.expression
      : initializer;
  return Boolean(
    object &&
      ts.isObjectLiteralExpression(object) &&
      object.properties.some(
        (property) =>
          ts.isPropertyAssignment(property) &&
          property.name.getText(source) === "columns" &&
          ts.isIdentifier(property.initializer) &&
          property.initializer.text === HELPER
      )
  );
}

function gridsWithoutHelper(path: string): {
  gridCount: number;
  bad: string[];
} {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const names = gridLocalNames(source);
  let gridCount = 0;
  const bad: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      names.has(node.tagName.getText(source))
    ) {
      gridCount++;
      if (!usesSharedColumnOwner(node.attributes, source)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart());
        bad.push(`${relative(APP_ROOT, path)}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { gridCount, bad };
}

describe("artifact list grids take their column props from artifactListColumnProps", () => {
  const results = artifactListModules().map(gridsWithoutHelper);

  it("finds exactly one shared grid for flat and tree modes", () => {
    expect(results.reduce((sum, result) => sum + result.gridCount, 0)).toBe(1);
    expect(registryOwnsColumnHelper()).toBe(true);
    expect(COLUMN_PROPS.length).toBeGreaterThan(0);
    expect(COLUMN_PROPS).toContain("headerActions");
    expect(COLUMN_PROPS).toContain("onSort");
  });

  it("has no artifact list grid that omits a registry-owned column port", () => {
    const bad = results.flatMap((result) => result.bad);
    expect(
      bad,
      `${CONTRACT}\nGrids without the shared ports: ${bad.join(", ")}`
    ).toEqual([]);
  });

  it("rejects a newly returned port that the grid omits", () => {
    const derived = columnPropNames(
      "export function artifactListColumnProps() { return { headerActions: true, onSort: true, newCapability: true }; }"
    );
    expect(derived).toContain("newCapability");
    const complete = ts.createSourceFile(
      "complete.tsx",
      syntheticGridFixture(derived),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    const missing = ts.createSourceFile(
      "missing.tsx",
      syntheticGridFixture(derived.filter((name) => name !== "newCapability")),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    expect(
      usesSharedColumnOwner(gridAttributes(complete), complete, derived)
    ).toBe(true);
    expect(
      usesSharedColumnOwner(gridAttributes(missing), missing, derived)
    ).toBe(false);
  });
});

function gridAttributes(source: ts.SourceFile): ts.JsxAttributes {
  let attributes: ts.JsxAttributes | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxSelfClosingElement(node) &&
      node.tagName.getText(source) === "GridTable"
    ) {
      attributes = node.attributes;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!attributes) {
    throw new Error("Expected a synthetic GridTable mount");
  }
  return attributes;
}

function syntheticGridFixture(names: readonly string[]): string {
  return `const columnProps = ARTIFACT_LIST_GRID_CAPABILITIES.columns(controller);
    const grid = <GridTable ${names.map((name) => `${name}={columnProps.${name}}`).join(" ")} />;`;
}
