import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { forEachNode, parseTypeScriptFile } from "./ts-ast.js";

const SCRIPTS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "scripts"
);

export function parseDesktopScript(fileName: string): ts.SourceFile {
  return parseTypeScriptFile(path.join(SCRIPTS_DIR, fileName));
}

export function namedImportsFrom(
  source: ts.SourceFile,
  moduleSpecifier: string
): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    if (
      !(
        ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
      ) ||
      node.moduleSpecifier.text !== moduleSpecifier
    ) {
      return;
    }
    const bindings = node.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      names.push(...bindings.elements.map((element) => element.name.text));
    }
  });
  return names.sort();
}

export function declaredFunctionNames(source: ts.SourceFile): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name) {
      names.push(node.name.text);
    }
  });
  return names;
}

export function calledIdentifiers(source: ts.SourceFile): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      names.push(node.expression.text);
    }
  });
  return names;
}

export function requiredNamesFrom(
  source: ts.SourceFile,
  moduleSpecifier: string
): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) {
      return;
    }
    if (
      !(
        isRequireCallOf(node.initializer, moduleSpecifier) &&
        ts.isObjectBindingPattern(node.name)
      )
    ) {
      return;
    }
    for (const element of node.name.elements) {
      if (ts.isIdentifier(element.name)) {
        names.push(element.name.text);
      }
    }
  });
  return names.sort();
}

export function accessedProperties(
  source: ts.SourceFile,
  objectName: string
): string[] {
  const properties = new Set<string>();
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === objectName
    ) {
      properties.add(node.name.text);
    }
  });
  return [...properties].sort();
}

export function numericArgumentsOf(
  source: ts.SourceFile,
  calleeName: string
): number[][] {
  const perCall: number[][] = [];
  forEachNode(source, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    const numbers: number[] = [];
    for (const argument of node.arguments) {
      if (ts.isNumericLiteral(argument)) {
        numbers.push(Number(argument.text));
      }
    }
    perCall.push(numbers);
  });
  return perCall;
}

export function callArgumentIdentifiers(
  source: ts.SourceFile,
  calleeName: string
): (string | null)[][] {
  const perCall: (string | null)[][] = [];
  forEachNode(source, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    perCall.push(
      node.arguments.map((argument) =>
        ts.isIdentifier(argument) ? argument.text : null
      )
    );
  });
  return perCall;
}

export function variableInitializerCallees(
  source: ts.SourceFile
): Record<string, string> {
  const byName: Record<string, string> = Object.create(null);
  forEachNode(source, (node) => {
    if (
      !(
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined &&
        ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression)
      )
    ) {
      return;
    }
    byName[node.name.text] = node.initializer.expression.text;
  });
  return byName;
}

export function methodsCalledOn(
  source: ts.SourceFile,
  receiverPath: string
): string[] {
  const methods = new Set<string>();
  forEachNode(source, (node) => {
    if (
      !(
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression)
      )
    ) {
      return;
    }
    if (dottedName(node.expression.expression) === receiverPath) {
      methods.add(node.expression.name.text);
    }
  });
  return [...methods].sort();
}

function dottedName(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  if (!(ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name))) {
    return null;
  }
  const receiver = dottedName(node.expression);
  return receiver === null ? null : `${receiver}.${node.name.text}`;
}

function isRequireCallOf(node: ts.Node, moduleSpecifier: string): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "require" &&
    node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0]) &&
    node.arguments[0].text === moduleSpecifier
  );
}
