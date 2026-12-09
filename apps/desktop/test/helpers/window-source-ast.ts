import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ObjectLiteralExpression,
  PropertyName,
  SourceFile,
} from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isComputedPropertyName,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isStringLiteralLike,
  isVariableDeclaration,
  type Node,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { collectTsFiles } from "./collect-ts-files.js";

const helpersDir = path.dirname(fileURLToPath(import.meta.url));

export const WINDOW_SOURCE_PATH = path.resolve(
  helpersDir,
  "..",
  "..",
  "src/main/lifecycle/create-desktop-browser-window.ts"
);

export const DESKTOP_SOURCE_DIR = path.resolve(helpersDir, "..", "..", "src");

export function parseWindowSource(): SourceFile {
  return createSourceFile(
    WINDOW_SOURCE_PATH,
    readFileSync(WINDOW_SOURCE_PATH, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

export function findBrowserWindowOptions(
  source: SourceFile
): ObjectLiteralExpression[] {
  const found: ObjectLiteralExpression[] = [];
  const localNames = browserWindowLocalNames(source);
  const visit = (node: Node): void => {
    if (
      isNewExpression(node) &&
      namesBrowserWindow(node.expression, localNames)
    ) {
      const [options] = node.arguments ?? [];
      if (options && isObjectLiteralExpression(options)) {
        found.push(options);
      }
    }
    forEachChild(node, visit);
  };
  visit(source);
  return found;
}

export function countBrowserWindowConstructions(source: SourceFile): number {
  let constructions = 0;
  const localNames = browserWindowLocalNames(source);
  const visit = (node: Node): void => {
    if (
      isNewExpression(node) &&
      namesBrowserWindow(node.expression, localNames)
    ) {
      constructions += 1;
    }
    forEachChild(node, visit);
  };
  visit(source);
  return constructions;
}

export type LocatedWebPreferences = {
  module: string;
  source: SourceFile;
  literal: ObjectLiteralExpression;
};

export type RendererTrustBoundaryScan = {
  scannedModules: string[];
  browserWindowModules: string[];
  webPreferences: LocatedWebPreferences[];
};

export function scanDesktopSourceForRendererTrustBoundary(): RendererTrustBoundaryScan {
  const filePaths = collectTsFiles(DESKTOP_SOURCE_DIR).sort();
  const scannedModules: string[] = [];
  const browserWindowModules: string[] = [];
  const webPreferences: LocatedWebPreferences[] = [];
  for (const filePath of filePaths) {
    const source = createSourceFile(
      filePath,
      readFileSync(filePath, "utf8"),
      ScriptTarget.Latest,
      false,
      ScriptKind.TS
    );
    const module = path.relative(DESKTOP_SOURCE_DIR, filePath);
    scannedModules.push(module);
    const localNames = browserWindowLocalNames(source);
    let constructs = false;
    const visit = (node: Node): void => {
      if (
        isNewExpression(node) &&
        namesBrowserWindow(node.expression, localNames)
      ) {
        constructs = true;
      }
      if (isObjectLiteralExpression(node)) {
        collectWebPreferencesOf(node, module, source, webPreferences);
      }
      forEachChild(node, visit);
    };
    visit(source);
    if (constructs) {
      browserWindowModules.push(module);
    }
  }
  return { scannedModules, browserWindowModules, webPreferences };
}

export function findWebPreferences(
  options: ObjectLiteralExpression
): ObjectLiteralExpression | undefined {
  for (const property of options.properties) {
    if (
      isPropertyAssignment(property) &&
      propertyKeyText(property.name) === "webPreferences" &&
      isObjectLiteralExpression(property.initializer)
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

export function topLevelPropertyValueText(
  options: ObjectLiteralExpression,
  key: string,
  source: SourceFile
): string | undefined {
  for (const property of options.properties) {
    if (
      isPropertyAssignment(property) &&
      isIdentifier(property.name) &&
      property.name.text === key
    ) {
      return property.initializer.getText(source);
    }
  }
  return undefined;
}

function browserWindowLocalNames(source: SourceFile): Set<string> {
  const names = new Set<string>(["BrowserWindow"]);
  const visit = (node: Node): void => {
    addRenamedImportBinding(node, names);
    addRenamedDestructureBinding(node, names);
    forEachChild(node, visit);
  };
  visit(source);
  return names;
}

function namesBrowserWindow(callee: Node, localNames: Set<string>): boolean {
  if (isIdentifier(callee)) {
    return localNames.has(callee.text);
  }
  if (isPropertyAccessExpression(callee)) {
    return callee.name.text === "BrowserWindow";
  }
  return false;
}

function addRenamedImportBinding(node: Node, names: Set<string>): void {
  if (!isImportDeclaration(node)) {
    return;
  }
  const bindings = node.importClause?.namedBindings;
  if (!(bindings && isNamedImports(bindings))) {
    return;
  }
  for (const element of bindings.elements) {
    if (element.propertyName?.text === "BrowserWindow") {
      names.add(element.name.text);
    }
  }
}

function addRenamedDestructureBinding(node: Node, names: Set<string>): void {
  if (!(isVariableDeclaration(node) && isObjectBindingPattern(node.name))) {
    return;
  }
  for (const element of node.name.elements) {
    if (
      element.propertyName &&
      propertyKeyText(element.propertyName) === "BrowserWindow" &&
      isIdentifier(element.name)
    ) {
      names.add(element.name.text);
    }
  }
}

function propertyKeyText(name: PropertyName): string | undefined {
  if (isIdentifier(name)) {
    return name.text;
  }
  if (isStringLiteralLike(name)) {
    return name.text;
  }
  if (isComputedPropertyName(name) && isStringLiteralLike(name.expression)) {
    return name.expression.text;
  }
  return undefined;
}

function collectWebPreferencesOf(
  literal: ObjectLiteralExpression,
  module: string,
  source: SourceFile,
  found: LocatedWebPreferences[]
): void {
  for (const property of literal.properties) {
    if (isSpreadAssignment(property)) {
      continue;
    }
    if (propertyKeyText(property.name) !== "webPreferences") {
      continue;
    }
    if (
      !(
        isPropertyAssignment(property) &&
        isObjectLiteralExpression(property.initializer)
      )
    ) {
      throw new Error(
        `webPreferences must be an inline object literal to be checked structurally, but ${module} writes it as \`${property.getText(source)}\``
      );
    }
    found.push({ module, source, literal: property.initializer });
  }
}
