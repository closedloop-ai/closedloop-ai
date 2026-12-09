import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { resolveModuleFile } from "./resolve-workspace-module";

export function spreadPropNames(
  expression: ts.Expression,
  source: ts.SourceFile,
  describeHost: () => string,
  seen: ReadonlySet<string> = new Set()
): ReadonlySet<string> {
  const inner = unwrap(expression);
  if (ts.isObjectLiteralExpression(inner)) {
    return objectLiteralKeys(inner, source, describeHost, seen);
  }
  if (ts.isConditionalExpression(inner)) {
    return intersect(
      spreadPropNames(inner.whenTrue, source, describeHost, seen),
      spreadPropNames(inner.whenFalse, source, describeHost, seen)
    );
  }
  if (ts.isIdentifier(inner)) {
    if (seen.has(inner.text)) {
      throw new Error(
        `surface-capability-parity: ${describeHost()} spreads "${inner.text}", whose initializer refers back to itself, so which capabilities it supplies cannot be read. Pass them by name.`
      );
    }
    const declaring = importedFrom(inner.text, source, describeHost) ?? {
      initializer: soleInitializerOf(inner.text, source, describeHost),
      source,
    };
    return spreadPropNames(
      declaring.initializer,
      declaring.source,
      describeHost,
      new Set([...seen, inner.text])
    );
  }
  if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression)) {
    return callPropNames(inner.expression.text, describeHost, seen);
  }
  throw new Error(
    `surface-capability-parity: ${describeHost()} spreads an expression the check cannot resolve to a prop set. Pass the props by name, or spread a named object literal declared in the same module.`
  );
}

const SHARED_PROP_FACTORIES: ReadonlyMap<string, string> = new Map([
  [
    "artifactListColumnProps",
    path.resolve(
      import.meta.dirname,
      "../../../../packages/app/shared/components/generic-artifact-surface/preview/components/artifact-list-column-props.tsx"
    ),
  ],
]);

function callPropNames(
  callee: string,
  describeHost: () => string,
  seen: ReadonlySet<string>
): ReadonlySet<string> {
  const chain = `call:${callee}`;
  const factoryFile = SHARED_PROP_FACTORIES.get(callee);
  const declaring = factoryFile
    ? ts.createSourceFile(
        factoryFile,
        readFileSync(factoryFile, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
      )
    : undefined;
  const declaration = declaring?.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === callee
  );
  const returns = declaration?.body ? returnStatementsOf(declaration.body) : [];
  const [only] = returns;
  const literal = only?.expression ? unwrap(only.expression) : undefined;
  if (
    !declaring ||
    seen.has(chain) ||
    returns.length !== 1 ||
    !literal ||
    !ts.isObjectLiteralExpression(literal)
  ) {
    throw new Error(
      `surface-capability-parity: ${describeHost()} spreads an expression the check cannot resolve to a prop set. Pass the props by name, or spread a named object literal declared in the same module.`
    );
  }
  return objectLiteralKeys(
    literal,
    declaring,
    describeHost,
    new Set([...seen, chain])
  );
}

function returnStatementsOf(body: ts.Block): ts.ReturnStatement[] {
  const found: ts.ReturnStatement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isReturnStatement(node)) {
      found.push(node);
    }
    if (!ts.isFunctionLike(node)) {
      ts.forEachChild(node, visit);
    }
  };
  ts.forEachChild(body, visit);
  return found;
}

function unwrap(expression: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(expression)) {
    return unwrap(expression.expression);
  }
  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    return unwrap(expression.expression);
  }
  return expression;
}

function objectLiteralKeys(
  literal: ts.ObjectLiteralExpression,
  source: ts.SourceFile,
  describeHost: () => string,
  seen: ReadonlySet<string>
): ReadonlySet<string> {
  const names = new Set<string>();
  for (const property of literal.properties) {
    if (ts.isSpreadAssignment(property)) {
      for (const name of spreadPropNames(
        property.expression,
        source,
        describeHost,
        seen
      )) {
        names.add(name);
      }
      continue;
    }
    if (!property.name || ts.isComputedPropertyName(property.name)) {
      throw new Error(
        `surface-capability-parity: ${describeHost()} spreads an object with a computed or unnamed key, so which capabilities it supplies cannot be read. Pass them by name.`
      );
    }
    names.add(property.name.getText(source));
  }
  return names;
}

function soleInitializerOf(
  name: string,
  source: ts.SourceFile,
  describeHost: () => string
): ts.Expression {
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      found.push(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  const [only] = found;
  if (!only || found.length > 1) {
    throw new Error(
      `surface-capability-parity: ${describeHost()} spreads "${name}", which this module declares ${found.length} times, so which capabilities it supplies cannot be read. Pass them by name.`
    );
  }
  return only;
}

function intersect(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>
): ReadonlySet<string> {
  const shared = new Set<string>();
  for (const name of left) {
    if (right.has(name)) {
      shared.add(name);
    }
  }
  return shared;
}

function importedFrom(
  name: string,
  source: ts.SourceFile,
  describeHost: () => string
): { initializer: ts.Expression; source: ts.SourceFile } | undefined {
  const specifier = importSpecifierFor(name, source);
  if (!specifier) {
    return undefined;
  }
  const resolved = resolveModuleFile(source.fileName, specifier);
  if (!resolved) {
    return undefined;
  }
  const declaring = ts.createSourceFile(
    resolved,
    readFileSync(resolved, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const initializer = soleInitializerOf(name, declaring, describeHost);
  return { initializer, source: declaring };
}

function importSpecifierFor(
  name: string,
  source: ts.SourceFile
): string | undefined {
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier)
      )
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!(bindings && ts.isNamedImports(bindings))) {
      continue;
    }
    for (const element of bindings.elements) {
      if (element.name.text === name) {
        return statement.moduleSpecifier.text;
      }
    }
  }
  return undefined;
}
