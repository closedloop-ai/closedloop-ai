import assert from "node:assert/strict";
import ts from "typescript6";
import { describe, test } from "vitest";
import { collectTsFiles } from "./helpers/collect-ts-files.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const MAIN_DIR = "src/main";
const CONFIG_PATH = "vite.main.config.ts";
const WORKER_ENTRIES_CONST = "MAIN_WORKER_ENTRIES";
const MAIN_INPUT_PROPERTY_PATH = ["build", "rollupOptions", "input"] as const;
const WORKER_SPECIFIER_PREFIX = "./";
const WORKER_SPECIFIER_SUFFIX = ".js";

describe("desktop forked-worker entry bundling (PLN-999)", () => {
  test('every new URL("./<name>.js", import.meta.url) worker is a declared main-build entry', () => {
    const declared = declaredEntryNames(parseTypeScriptFile(CONFIG_PATH));

    const referenced = new Set<string>();
    for (const file of collectTsFiles(MAIN_DIR)) {
      for (const name of workerEntryNamesReferencedIn(
        parseTypeScriptFile(file)
      )) {
        referenced.add(name);
      }
    }

    assert.ok(
      referenced.has("db-host-worker"),
      "expected to find the db-host-worker runtime reference in src/main"
    );

    const missing = [...referenced].filter((name) => !declared.has(name));
    assert.deepEqual(
      missing,
      [],
      `These forked-worker entry points are referenced via new URL(import.meta.url) but are NOT declared as main-build rollup inputs, so they will be dropped from dist/main and crash the fork at runtime. Add each to ${WORKER_ENTRIES_CONST} in ${CONFIG_PATH}:\n${missing.join("\n")}`
    );
  });

  test("a registry the MAIN rollup input does not spread is NOT declared", () => {
    const withSpread = declaredEntryNames(
      configFixture(`...${WORKER_ENTRIES_CONST},`)
    );
    const withoutSpread = declaredEntryNames(configFixture(""));

    assert.ok(withSpread.has("db-host-worker"));
    assert.deepEqual([...withoutSpread], ["index"]);
  });
});

function configFixture(inputSpread: string): ts.SourceFile {
  return ts.createSourceFile(
    CONFIG_PATH,
    `const ${WORKER_ENTRIES_CONST} = { "db-host-worker": "w.ts" };\n` +
      `export default defineConfig({ build: { rollupOptions: { input: { index: "i.ts", ${inputSpread} } } } });\n`,
    ts.ScriptTarget.Latest,
    false
  );
}

function declaredEntryNames(config: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  collectEntryNames(mainRollupInputLiteral(config), config, names, new Set());
  return names;
}

function collectEntryNames(
  literal: ts.ObjectLiteralExpression | undefined,
  config: ts.SourceFile,
  names: Set<string>,
  visited: Set<string>
): void {
  for (const property of literal?.properties ?? []) {
    if (ts.isSpreadAssignment(property)) {
      collectSpreadEntryNames(property, config, names, visited);
      continue;
    }
    const name = propertyKey(property);
    if (name !== undefined) {
      names.add(name);
    }
  }
}

function collectSpreadEntryNames(
  property: ts.SpreadAssignment,
  config: ts.SourceFile,
  names: Set<string>,
  visited: Set<string>
): void {
  if (!ts.isIdentifier(property.expression)) {
    return;
  }
  const spreadName = property.expression.text;
  if (visited.has(spreadName)) {
    return;
  }
  visited.add(spreadName);
  collectEntryNames(
    objectLiteralNamed(config, spreadName),
    config,
    names,
    visited
  );
}

function objectLiteralNamed(
  config: ts.SourceFile,
  name: string
): ts.ObjectLiteralExpression | undefined {
  let found: ts.ObjectLiteralExpression | undefined;
  forEachNode(config, (node) => {
    if (
      found === undefined &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      found = node.initializer;
    }
  });
  return found;
}

function mainRollupInputLiteral(
  config: ts.SourceFile
): ts.ObjectLiteralExpression | undefined {
  let literal = exportedConfigLiteral(config);
  for (const key of MAIN_INPUT_PROPERTY_PATH) {
    literal = propertyObjectLiteral(literal, key);
  }
  return literal;
}

function exportedConfigLiteral(
  config: ts.SourceFile
): ts.ObjectLiteralExpression | undefined {
  let found: ts.ObjectLiteralExpression | undefined;
  forEachNode(config, (node) => {
    if (found !== undefined || !ts.isExportAssignment(node)) {
      return;
    }
    const expression = node.expression;
    if (ts.isObjectLiteralExpression(expression)) {
      found = expression;
      return;
    }
    const argument = ts.isCallExpression(expression)
      ? expression.arguments[0]
      : undefined;
    if (argument !== undefined && ts.isObjectLiteralExpression(argument)) {
      found = argument;
    }
  });
  return found;
}

function propertyObjectLiteral(
  literal: ts.ObjectLiteralExpression | undefined,
  key: string
): ts.ObjectLiteralExpression | undefined {
  for (const property of literal?.properties ?? []) {
    if (
      ts.isPropertyAssignment(property) &&
      propertyKey(property) === key &&
      ts.isObjectLiteralExpression(property.initializer)
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

function propertyKey(
  property: ts.ObjectLiteralElementLike
): string | undefined {
  const name = property.name;
  if (
    name !== undefined &&
    (ts.isIdentifier(name) || ts.isStringLiteralLike(name))
  ) {
    return name.text;
  }
  return undefined;
}

function workerEntryNamesReferencedIn(source: ts.SourceFile): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    const name = workerEntryName(node);
    if (name !== undefined) {
      names.push(name);
    }
  });
  return names;
}

function workerEntryName(node: ts.Node): string | undefined {
  if (!ts.isNewExpression(node)) {
    return undefined;
  }
  if (!(ts.isIdentifier(node.expression) && node.expression.text === "URL")) {
    return undefined;
  }
  const [specifier, base] = node.arguments ?? [];
  if (specifier === undefined || !ts.isStringLiteralLike(specifier)) {
    return undefined;
  }
  if (base === undefined || !isImportMetaUrl(base)) {
    return undefined;
  }
  const { text } = specifier;
  if (
    !(
      text.startsWith(WORKER_SPECIFIER_PREFIX) &&
      text.endsWith(WORKER_SPECIFIER_SUFFIX)
    )
  ) {
    return undefined;
  }
  return text.slice(
    WORKER_SPECIFIER_PREFIX.length,
    -WORKER_SPECIFIER_SUFFIX.length
  );
}

function isImportMetaUrl(node: ts.Node): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "url" &&
    ts.isMetaProperty(node.expression)
  );
}
