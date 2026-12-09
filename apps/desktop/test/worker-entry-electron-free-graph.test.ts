import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript6";
import { afterAll, describe, test } from "vitest";
import { collectTsFiles } from "./helpers/collect-ts-files.js";
import {
  electronOnlyReferencesReachableFrom,
  electronOnlyViolations,
  unreadableMessage,
} from "./helpers/electron-free-graph-walk.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const MAIN_DIR = "src/main";
const CONFIG_PATH = "vite.main.config.ts";
const WORKER_ENTRIES_CONST = "MAIN_WORKER_ENTRIES";

const EXPECTED_WORKER_THREAD_ENTRIES = [
  "agent-session-sync-payload-worker",
  "attribution-worker",
  "db-store-worker",
  "transcript-inventory-worker",
];

const EXPECTED_UTILITY_PROCESS_ENTRIES = [
  "db-host-worker",
  "historical-parse-worker",
  "opencode-materialize-worker",
  "pack-scan-worker",
];

const UTILITY_PROCESS_FORKING_MODULES = [
  "src/main/database/db-host/db-host-client.ts",
  "src/main/collectors/engine/utility-process-historical-parse-runner.ts",
  "src/main/transcript-sync/utility-process-opencode-materialize-runner.ts",
  "src/main/packs/utility-process-pack-scan-runner.ts",
];

const JS_SUFFIX = ".js";
const WORKER_SPECIFIER_PREFIX = "./";

describe("worker-thread entry module graphs are electron-free (ISS-8906)", () => {
  test("no node:worker_threads entry can reach electron, electron-log or electron-store", () => {
    assert.deepEqual(
      [...declaredWorkerEntrySources().keys()].sort(),
      [
        ...EXPECTED_WORKER_THREAD_ENTRIES,
        ...EXPECTED_UTILITY_PROCESS_ENTRIES,
      ].sort(),
      `Every ${WORKER_ENTRIES_CONST} entry in ${CONFIG_PATH} must be classified: a worker thread (EXPECTED_WORKER_THREAD_ENTRIES, held to this rule) or a utility-process child (EXPECTED_UTILITY_PROCESS_ENTRIES). An unclassified entry is one this test never walks.`
    );

    const entries = workerThreadEntrySourcePaths();

    assert.deepEqual(
      [...entries.keys()].sort(),
      EXPECTED_WORKER_THREAD_ENTRIES,
      `Discovered node:worker_threads entries do not match the expected set. Either ${WORKER_ENTRIES_CONST} in ${CONFIG_PATH} changed, or the "new Worker(new URL(...))" scan over ${MAIN_DIR} stopped matching one of them. Update ${"EXPECTED_WORKER_THREAD_ENTRIES"} deliberately when an entry is genuinely added or removed.`
    );

    const { violations, unreadable } = electronOnlyViolations(entries);

    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));

    assert.deepEqual(
      violations,
      [],
      `These node:worker_threads entries reach an Electron-only package in their evaluated import graph. A worker thread has no "electron" built-in, so the graph throws "Cannot find module 'electron'" on load and the worker's work never happens:\n${violations.join("\n")}`
    );
  });

  test("no utility-process entry can reach electron, electron-log or electron-store (ISS-13453)", () => {
    const declared = declaredWorkerEntrySources();
    const entries = new Map<string, string>();
    for (const name of EXPECTED_UTILITY_PROCESS_ENTRIES) {
      const sourcePath = declared.get(name);
      assert.ok(
        sourcePath !== undefined,
        `${name} is not declared in ${WORKER_ENTRIES_CONST} (${CONFIG_PATH})`
      );
      entries.set(name, sourcePath);
    }

    const { violations, unreadable } = electronOnlyViolations(entries);

    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));

    assert.deepEqual(
      violations,
      [],
      `These utility-process entries reach an Electron-only package in their evaluated import graph. Under plain Node (the headless daemon's forkNodeUtilityProcess) there is no "electron" built-in, so the graph throws "Cannot find module 'electron'" on load:\n${violations.join("\n")}`
    );
  });

  test("the modules that fork those entries link without electron (ISS-13453)", () => {
    const entries = new Map(
      UTILITY_PROCESS_FORKING_MODULES.map((file) => [path.basename(file), file])
    );

    const { violations, unreadable } = electronOnlyViolations(entries);

    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));
    assert.deepEqual(
      violations,
      [],
      `These utility-process runners reach an Electron-only package at link time, so plain Node cannot import them:\n${violations.join("\n")}`
    );
  });

  test("the graph walk reports every Electron-only reference, not just the first", () => {
    const root = makeFixtureDir();
    writeFixture(
      root,
      "entry.ts",
      'const m = await import("./host.js");\nexport default m;\n'
    );
    writeFixture(
      root,
      "host.ts",
      'import "./logging.js";\nimport "./nested/store.js";\nimport type { Foo } from "electron";\nexport type Bar = Foo;\n'
    );
    writeFixture(
      root,
      "logging.ts",
      'import electronLog from "electron-log/main.js";\nexport default electronLog;\n'
    );
    writeFixture(
      root,
      "nested/store.ts",
      'import Store from "electron-store";\nexport default Store;\n'
    );

    const { references } = electronOnlyReferencesReachableFrom(
      path.join(root, "entry.ts")
    );

    assert.deepEqual(
      references.map((reference) => reference.specifier).sort(),
      ["electron-log/main.js", "electron-store"],
      "expected BOTH independent chains — reporting only the first is what let ISS-8906's second entry point survive a fix for the first"
    );
    assert.deepEqual(
      references[0].chain.map((file) => path.basename(file)),
      ["entry.ts", "host.ts", "logging.ts"]
    );
  });

  test("a .mjs or .cjs dependency is walked, not silently skipped", () => {
    const root = makeFixtureDir();
    writeFixture(
      root,
      "entry.ts",
      'import "./esm-only.mjs";\nimport "./cjs-only.cjs";\nexport const ok = 1;\n'
    );
    writeFixture(
      root,
      "esm-only.mts",
      'import { app } from "electron";\nexport default app;\n'
    );
    writeFixture(
      root,
      "cjs-only.cts",
      'import Store from "electron-store";\nexport default Store;\n'
    );

    assert.deepEqual(
      electronOnlyReferencesReachableFrom(path.join(root, "entry.ts"))
        .references.map((reference) => reference.specifier)
        .sort(),
      ["electron", "electron-store"],
      "expected BOTH suffix families walked — a resolver that maps only .js reports [] here, which is this guard passing over a subgraph it never read"
    );
  });

  test("a clean synthetic graph produces no violations", () => {
    const root = makeFixtureDir();
    writeFixture(
      root,
      "entry.ts",
      'import "./safe.js";\nexport const ok = 1;\n'
    );
    writeFixture(
      root,
      "safe.ts",
      'import type { Foo } from "electron";\nexport type Bar = Foo;\n'
    );

    assert.deepEqual(
      electronOnlyReferencesReachableFrom(path.join(root, "entry.ts"))
        .references,
      []
    );
  });

  test("an unresolvable relative specifier is reported, not silently dropped", () => {
    const root = makeFixtureDir();
    writeFixture(
      root,
      "entry.ts",
      'import "./seed.json";\nimport "./gone.js";\nexport const ok = 1;\n'
    );

    const { references, unresolved } = electronOnlyReferencesReachableFrom(
      path.join(root, "entry.ts")
    );

    assert.deepEqual(references, []);
    assert.deepEqual(
      unresolved.map((miss) => miss.specifier).sort(),
      ["./gone.js", "./seed.json"],
      "both unresolvable specifiers must be recorded — collapsing them into the visited check is what let a dropped subgraph read as clean"
    );
  });
});

const fixtureRoots: string[] = [];

afterAll(() => {
  for (const root of fixtureRoots) {
    rmSync(root, { recursive: true, force: true });
  }
});

function makeFixtureDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), "worker-graph-"));
  fixtureRoots.push(root);
  return root;
}

function writeFixture(
  root: string,
  relativePath: string,
  source: string
): void {
  const full = path.join(root, relativePath);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, source, "utf8");
}

function workerThreadEntrySourcePaths(): Map<string, string> {
  const declared = declaredWorkerEntrySources();
  const result = new Map<string, string>();
  for (const file of collectTsFiles(MAIN_DIR)) {
    for (const name of workerThreadEntryNamesIn(parseTypeScriptFile(file))) {
      const source = declared.get(name);
      if (source !== undefined) {
        result.set(name, source);
      }
    }
  }
  return result;
}

function declaredWorkerEntrySources(): Map<string, string> {
  const config = parseTypeScriptFile(CONFIG_PATH);
  const sources = new Map<string, string>();
  forEachNode(config, (node) => {
    if (
      !(
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === WORKER_ENTRIES_CONST &&
        node.initializer !== undefined &&
        ts.isObjectLiteralExpression(node.initializer)
      )
    ) {
      return;
    }
    for (const property of node.initializer.properties) {
      const key = propertyKey(property);
      const value = resolveCallArgument(property);
      if (key !== undefined && value !== undefined) {
        sources.set(key, value);
      }
    }
  });
  return sources;
}

function resolveCallArgument(
  property: ts.ObjectLiteralElementLike
): string | undefined {
  if (!ts.isPropertyAssignment(property)) {
    return undefined;
  }
  const call = property.initializer;
  if (
    !(
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      call.expression.text === "resolve"
    )
  ) {
    return undefined;
  }
  const [argument] = call.arguments;
  return argument !== undefined && ts.isStringLiteralLike(argument)
    ? argument.text
    : undefined;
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

function workerThreadEntryNamesIn(source: ts.SourceFile): string[] {
  const names: string[] = [];
  forEachNode(source, (node) => {
    if (
      !(
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "Worker"
      )
    ) {
      return;
    }
    const [argument] = node.arguments ?? [];
    const name =
      argument !== undefined && ts.isNewExpression(argument)
        ? workerUrlEntryName(argument)
        : undefined;
    if (name !== undefined) {
      names.push(name);
    }
  });
  return names;
}

function workerUrlEntryName(node: ts.NewExpression): string | undefined {
  if (!(ts.isIdentifier(node.expression) && node.expression.text === "URL")) {
    return undefined;
  }
  const [specifier, base] = node.arguments ?? [];
  if (
    specifier === undefined ||
    !ts.isStringLiteralLike(specifier) ||
    base === undefined ||
    !isImportMetaUrl(base)
  ) {
    return undefined;
  }
  const { text } = specifier;
  if (!(text.startsWith(WORKER_SPECIFIER_PREFIX) && text.endsWith(JS_SUFFIX))) {
    return undefined;
  }
  return text.slice(WORKER_SPECIFIER_PREFIX.length, -JS_SUFFIX.length);
}

function isImportMetaUrl(node: ts.Node): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "url" &&
    ts.isMetaProperty(node.expression)
  );
}
