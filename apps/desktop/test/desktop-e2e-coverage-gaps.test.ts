import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import ts from "typescript6";
import { afterEach, describe, test } from "vitest";
import {
  setupFailures,
  uninstrumentedLaunches,
} from "./e2e/helpers/desktop-e2e-coverage-gaps.js";
import {
  COVERAGE_INCOMPLETE_DIR,
  COVERAGE_INCOMPLETE_SPECS,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";
import { UNINSTRUMENTED_LAUNCH_DIR } from "./e2e/helpers/electron-launch-attribution.js";
import { collectTsFiles } from "./helpers/collect-ts-files.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const E2E_DIR = fileURLToPath(new URL("./e2e", import.meta.url));
const SPAWN_FUNCTIONS = new Set([
  "spawn",
  "spawnSync",
  "execFile",
  "execFileSync",
  "fork",
  "exec",
  "execSync",
]);
const NON_ELECTRON_TOOLS = new Set(["git", "ps", "tar"]);
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const CHILD_PROCESS_MODULES = new Set(["node:child_process", "child_process"]);

function childProcessBindings(source: ts.SourceFile): {
  functions: Set<string>;
  namespaces: Set<string>;
} {
  const functions = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        CHILD_PROCESS_MODULES.has(statement.moduleSpecifier.text)
      )
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (clause?.name) {
      namespaces.add(clause.name.text);
    }
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
    } else if (bindings) {
      for (const element of bindings.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (SPAWN_FUNCTIONS.has(imported)) {
          functions.add(element.name.text);
        }
      }
    }
  }
  return { functions, namespaces };
}

function isSpawnCall(
  expression: ts.Expression,
  bound: { functions: Set<string>; namespaces: Set<string> }
): boolean {
  if (ts.isIdentifier(expression)) {
    return bound.functions.has(expression.text);
  }
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    bound.namespaces.has(expression.expression.text) &&
    SPAWN_FUNCTIONS.has(expression.name.text)
  );
}

function unlistedSpawns(file: string): string[] {
  const source = parseTypeScriptFile(file);
  const bound = childProcessBindings(source);
  const found: string[] = [];
  forEachNode(source, (node) => {
    if (!(ts.isCallExpression(node) && isSpawnCall(node.expression, bound))) {
      return;
    }
    const program = node.arguments[0];
    if (
      program &&
      ts.isStringLiteralLike(program) &&
      NON_ELECTRON_TOOLS.has(program.text)
    ) {
      return;
    }
    const { line } = source.getLineAndCharacterOfPosition(
      node.getStart(source)
    );
    found.push(`${path.relative(E2E_DIR, file)}:${line + 1}`);
  });
  return found;
}

describe("launches outside the harness", () => {
  test("every spawn in test/e2e is a known tool or belongs to a listed incomplete spec", () => {
    const listed = new Set(
      COVERAGE_INCOMPLETE_SPECS.map((entry) => entry.spec)
    );
    const unlisted: string[] = [];
    const listedWithSpawn = new Set<string>();
    for (const file of collectTsFiles(E2E_DIR)) {
      const spawns = unlistedSpawns(file);
      const name = path.relative(E2E_DIR, file).split(path.sep).join("/");
      if (spawns.length === 0 || NON_ELECTRON_SPAWN_FILES.has(name)) {
        continue;
      }
      if (listed.has(name)) {
        listedWithSpawn.add(name);
      } else {
        unlisted.push(...spawns);
      }
    }
    assert.deepEqual(
      unlisted,
      [],
      "a spawn here may start Electron outside launchElectronOrExplain, uninstrumented; route it through the harness or add its spec to COVERAGE_INCOMPLETE_SPECS with the reason"
    );
    assert.deepEqual(
      [...listed].filter((spec) => !listedWithSpawn.has(spec)),
      [],
      "a listed spec no longer spawns outside the harness; drop it from COVERAGE_INCOMPLETE_SPECS"
    );
  });

  test("the scan finds a spawn of the dev launcher and ignores git", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-gaps-"));
    dirs.push(dir);
    const file = path.join(dir, "probe.spec.ts");
    fs.writeFileSync(
      file,
      'import { spawn, execFileSync } from "node:child_process";\nexecFileSync("git", ["status"]);\nspawn(process.execPath, ["scripts/dev-launch.mjs"]);\n'
    );
    assert.equal(unlistedSpawns(file).length, 1);
  });
});

describe("uninstrumentedLaunches and setupFailures", () => {
  test("attribution writes where finalize reads", () => {
    assert.equal(UNINSTRUMENTED_LAUNCH_DIR, COVERAGE_INCOMPLETE_DIR);
  });

  test("read each recorded launch, and a setup error from a reduced record", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-gaps-"));
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, COVERAGE_INCOMPLETE_DIR));
    fs.writeFileSync(
      path.join(dir, COVERAGE_INCOMPLETE_DIR, "uninstrumented-1.json"),
      JSON.stringify({
        testId: "t1",
        retry: 1,
        file: "a.spec.ts",
        reason: "import: x",
      })
    );
    fs.writeFileSync(
      path.join(dir, COVERAGE_INCOMPLETE_DIR, "uninstrumented-2.json"),
      "{"
    );
    assert.deepEqual(uninstrumentedLaunches(dir), [
      { testId: "t1", retry: 1, spec: "a.spec.ts", reason: "import: x" },
      {
        testId: null,
        retry: null,
        spec: null,
        reason: "uninstrumented launch record uninstrumented-2.json unreadable",
      },
    ]);
    const ok = path.join(dir, "ok.json.gz");
    const broken = path.join(dir, "broken.json.gz");
    fs.writeFileSync(
      ok,
      gzipSync(JSON.stringify({ status: { errors: ["flush: slow"] } }))
    );
    fs.writeFileSync(
      broken,
      gzipSync(
        JSON.stringify({
          status: {
            errors: ["setup: no app.on"],
            test: { testId: "t2", retry: 0, file: "b.spec.ts" },
          },
        })
      )
    );
    assert.deepEqual(setupFailures([ok, broken]), [
      { testId: "t2", retry: 0, spec: "b.spec.ts", reason: "setup: no app.on" },
    ]);
    assert.deepEqual(uninstrumentedLaunches(path.join(dir, "missing")), []);
  });
});

const NON_ELECTRON_SPAWN_FILES = new Map([
  [
    "helpers/doc-sync-server.ts",
    "runs apps/doc-sync's in-memory launcher under node (ISS-14080)",
  ],
]);
