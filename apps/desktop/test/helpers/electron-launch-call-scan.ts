import { readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { forEachNode, parseTypeScriptFile } from "./ts-ast.js";

export const ELECTRON_LAUNCH_WRAPPER = "launchElectronOrExplain";
export const PLAYWRIGHT_MODULE = "@playwright/test";
const ELECTRON_EXPORT = "_electron";
const ELECTRON_RECEIVER_FLOOR = ["electron", ELECTRON_EXPORT];
export const RUNNER_SOURCE_EXTENSIONS = [".ts", ".tsx"];

export type ElectronBindings = {
  direct: Set<string>;
  namespaces: Set<string>;
};

export function harnessSourceFiles(dir: string, root: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...harnessSourceFiles(full, root));
    } else if (
      entry.isFile() &&
      RUNNER_SOURCE_EXTENSIONS.some((extension) =>
        entry.name.endsWith(extension)
      )
    ) {
      found.push(path.relative(root, full));
    }
  }
  return found;
}

export function electronBindings(source: ts.SourceFile): ElectronBindings {
  const bindings: ElectronBindings = {
    direct: new Set(ELECTRON_RECEIVER_FLOOR),
    namespaces: new Set<string>(),
  };
  for (const statement of source.statements) {
    const named = playwrightNamedBindings(statement);
    if (!named) {
      continue;
    }
    if (ts.isNamespaceImport(named)) {
      bindings.namespaces.add(named.name.text);
      continue;
    }
    for (const element of named.elements) {
      const imported = (element.propertyName ?? element.name).text;
      if (!element.isTypeOnly && imported === ELECTRON_EXPORT) {
        bindings.direct.add(element.name.text);
      }
    }
  }
  return bindings;
}

function playwrightNamedBindings(
  statement: ts.Statement
): ts.NamedImportBindings | undefined {
  if (
    !(
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === PLAYWRIGHT_MODULE
    )
  ) {
    return undefined;
  }
  const clause = statement.importClause;
  if (!clause || clause.isTypeOnly) {
    return undefined;
  }
  return clause.namedBindings;
}

export function countElectronLaunchCalls(
  root: ts.Node,
  bindings: ElectronBindings
): number {
  let count = 0;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "launch" &&
      isElectronReceiver(node.expression.expression, bindings)
    ) {
      count += 1;
    }
  });
  return count;
}

export function countWrappedElectronLaunchCalls(
  source: ts.SourceFile,
  bindings: ElectronBindings
): number {
  let count = 0;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === ELECTRON_LAUNCH_WRAPPER
    ) {
      count += countElectronLaunchCalls(node, bindings);
    }
  });
  return count;
}

function isElectronReceiver(
  receiver: ts.Expression,
  bindings: ElectronBindings
): boolean {
  if (ts.isIdentifier(receiver)) {
    return bindings.direct.has(receiver.text);
  }
  return (
    ts.isPropertyAccessExpression(receiver) &&
    receiver.name.text === ELECTRON_EXPORT &&
    ts.isIdentifier(receiver.expression) &&
    bindings.namespaces.has(receiver.expression.text)
  );
}

export function electronLaunchers(
  dir: string,
  root: string
): {
  relativePath: string;
  source: ts.SourceFile;
  bindings: ElectronBindings;
}[] {
  return harnessSourceFiles(dir, root)
    .map((relativePath) => {
      const source = parseTypeScriptFile(path.join(root, relativePath));
      return { relativePath, source, bindings: electronBindings(source) };
    })
    .filter(
      ({ source, bindings }) => countElectronLaunchCalls(source, bindings) > 0
    );
}
