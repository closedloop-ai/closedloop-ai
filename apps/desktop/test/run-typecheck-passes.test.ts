import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, test } from "vitest";
import {
  resolveTypecheckConcurrency,
  TYPECHECK_PROJECTS,
  type TypecheckProject,
} from "../scripts/typecheck-projects.mjs";
import { runTypecheckPasses } from "../scripts/typecheck-runner.mjs";

const desktopDir = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);
const CLI_SOURCE = path.join(desktopDir, "scripts/run-typecheck-passes.mjs");
const RUNNER_SOURCE = path.join(desktopDir, "scripts/typecheck-runner.mjs");
const PROJECTS_SOURCE = path.join(desktopDir, "scripts/typecheck-projects.mjs");

const projects = TYPECHECK_PROJECTS;
const GOOD_SOURCE = "export const ok: number = 1;\n";
const BAD_SOURCE = 'export const bad: number = "no";\n';

const SOLO_FAILED_RE = /solo: FAILED/;
const BRAVO_FAILED_RE = /bravo: FAILED/;
const ALPHA_OK_RE = /alpha: ok/;
const CHARLIE_OK_RE = /charlie: ok/;
const ONE_OF_THREE_FAILED_RE = /1 of 3 projects failed: bravo/;
const BRAVO_OUTPUT_HEADER_RE = /----- bravo output -----/;
const TS2322_RE = /TS2322/;

type FixtureProject = { name: string; source: string };

function runRunnerOverFixture(
  fixtures: readonly FixtureProject[],
  env: Record<string, string> = {},
  { viaSymlink = false }: { viaSymlink?: boolean } = {}
): { status: number | null; output: string } {
  const root = mkdtempSync(path.join(desktopDir, ".iss5375-fixture-"));
  const symlinkedRoot = `${root}-link`;
  try {
    const scripts = path.join(root, "scripts");
    mkdirSync(scripts, { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({}));

    const entries = fixtures.map((fixture) => {
      mkdirSync(path.join(root, fixture.name), { recursive: true });
      writeFileSync(path.join(root, fixture.name, "index.ts"), fixture.source);
      writeFileSync(
        path.join(root, `tsconfig.${fixture.name}.json`),
        JSON.stringify({
          compilerOptions: { strict: true, skipLibCheck: true },
          include: [`${fixture.name}/**/*.ts`],
        })
      );
      return {
        name: fixture.name,
        project: `tsconfig.${fixture.name}.json`,
        tsBuildInfoFile: `./tsconfig.${fixture.name}.tsbuildinfo`,
      };
    });

    writeFileSync(
      path.join(scripts, "typecheck-projects.mjs"),
      `export { resolveTypecheckConcurrency } from ${JSON.stringify(
        pathToFileURL(PROJECTS_SOURCE).href
      )};\nexport const TYPECHECK_PROJECTS = ${JSON.stringify(entries, null, 2)};\n`
    );
    copyFileSync(CLI_SOURCE, path.join(scripts, "run-typecheck-passes.mjs"));
    copyFileSync(RUNNER_SOURCE, path.join(scripts, "typecheck-runner.mjs"));

    let invokedRoot = root;
    if (viaSymlink) {
      symlinkSync(root, symlinkedRoot, "dir");
      invokedRoot = symlinkedRoot;
    }

    const result = spawnSync(
      process.execPath,
      [path.join(invokedRoot, "scripts", "run-typecheck-passes.mjs")],
      {
        cwd: invokedRoot,
        encoding: "utf8",
        timeout: 180_000,
        env: { ...process.env, ...env },
      }
    );
    return {
      status: result.status,
      output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
  } finally {
    rmSync(symlinkedRoot, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
}

describe("ISS-5375 desktop typecheck runner", () => {
  test("a failing project makes the whole run exit non-zero", () => {
    const result = runRunnerOverFixture([{ name: "solo", source: BAD_SOURCE }]);
    assert.notEqual(
      result.status,
      0,
      `a broken tsc project must fail the runner, got exit ${result.status}:\n${result.output}`
    );
    assert.match(result.output, SOLO_FAILED_RE);
  });

  test("the command still runs when invoked through a symlinked path", () => {
    const result = runRunnerOverFixture(
      [{ name: "solo", source: BAD_SOURCE }],
      {},
      { viaSymlink: true }
    );
    assert.notEqual(
      result.status,
      0,
      `invoked via a symlink the runner must still typecheck and fail, got exit ${result.status} with output:\n${result.output}`
    );
    assert.match(result.output, SOLO_FAILED_RE);
    assert.match(result.output, TS2322_RE);
  });

  test("a clean project exits zero", () => {
    const result = runRunnerOverFixture([
      { name: "solo", source: GOOD_SOURCE },
    ]);
    assert.equal(
      result.status,
      0,
      `a clean tsc project must pass the runner, got exit ${result.status}:\n${result.output}`
    );
  });

  test("a failure in a middle slot still fails a concurrent multi-project run", () => {
    const result = runRunnerOverFixture(
      [
        { name: "alpha", source: GOOD_SOURCE },
        { name: "bravo", source: BAD_SOURCE },
        { name: "charlie", source: GOOD_SOURCE },
      ],
      { DESKTOP_TYPECHECK_CONCURRENCY: "3" }
    );
    assert.notEqual(
      result.status,
      0,
      `a middle-slot failure must fail the run, got exit ${result.status}:\n${result.output}`
    );
    assert.match(result.output, BRAVO_FAILED_RE);
    assert.match(result.output, ALPHA_OK_RE);
    assert.match(result.output, CHARLIE_OK_RE);
    assert.match(result.output, ONE_OF_THREE_FAILED_RE);
  });

  test("every project's diagnostics are attributed to it", () => {
    const result = runRunnerOverFixture([
      { name: "alpha", source: GOOD_SOURCE },
      { name: "bravo", source: BAD_SOURCE },
    ]);
    assert.match(result.output, BRAVO_OUTPUT_HEADER_RE);
    assert.match(result.output, TS2322_RE);
  });

  test("the runner reaches the spawn boundary for every project in the real inventory", async () => {
    const spawned: TypecheckProject[] = [];
    const exitCode = await runTypecheckPasses({
      projects,
      concurrency: 2,
      spawnProject: (entry) => {
        spawned.push(entry);
        return Promise.resolve({ name: entry.name, code: 0, elapsedMs: 0 });
      },
    });

    assert.equal(exitCode, 0, "an all-passing inventory must aggregate to 0");
    assert.deepEqual(
      spawned,
      [...projects],
      "the runner did not hand every TYPECHECK_PROJECTS entry to the spawn seam exactly once, in inventory order — something between the exported array and the spawn is filtering or rewriting it"
    );
  });

  test("the coverage guard's predicate rejects a filtered inventory", async () => {
    const spawned: TypecheckProject[] = [];
    await runTypecheckPasses({
      projects: projects.filter((entry) => entry.name !== "tests"),
      concurrency: 2,
      spawnProject: (entry) => {
        spawned.push(entry);
        return Promise.resolve({ name: entry.name, code: 0, elapsedMs: 0 });
      },
    });
    assert.notDeepEqual(spawned, [...projects]);
  });

  test("an empty inventory fails rather than reporting a vacuous success", async () => {
    let spawnCalls = 0;
    const exitCode = await runTypecheckPasses({
      projects: [],
      concurrency: 2,
      spawnProject: (entry) => {
        spawnCalls += 1;
        return Promise.resolve({ name: entry.name, code: 0, elapsedMs: 0 });
      },
    });
    assert.notEqual(exitCode, 0, "an empty inventory must not exit 0");
    assert.equal(spawnCalls, 0);
  });

  test("a single failing project outweighs later-finishing passes", async () => {
    const exitCode = await runTypecheckPasses({
      projects,
      concurrency: 5,
      spawnProject: (entry) => {
        const code = entry.name === "main" ? 1 : 0;
        return new Promise((resolveResult) => {
          setTimeout(
            () => resolveResult({ name: entry.name, code, elapsedMs: 0 }),
            code === 0 ? 20 : 0
          );
        });
      },
    });
    assert.notEqual(
      exitCode,
      0,
      "one failing project must fail the aggregate even when every other project finishes after it"
    );
  });

  test("every project has a distinct name, config, and tsbuildinfo", () => {
    assert.ok(projects.length >= 5, "expected at least the five tsc projects");
    for (const key of ["name", "project", "tsBuildInfoFile"] as const) {
      const values = projects.map((entry) => entry[key]);
      assert.equal(
        new Set(values).size,
        values.length,
        `duplicate ${key} in TYPECHECK_PROJECTS`
      );
    }
  });

  test("concurrency is bounded and never below 1", () => {
    assert.equal(resolveTypecheckConcurrency(undefined, 10), 2);
    assert.equal(resolveTypecheckConcurrency("", 10), 2);
    assert.equal(resolveTypecheckConcurrency(undefined, 1), 1);
    assert.equal(resolveTypecheckConcurrency("1", 10), 1);
    assert.equal(resolveTypecheckConcurrency("4", 2), 4);
    assert.equal(resolveTypecheckConcurrency(" 3 ", 10), 3);
    assert.equal(resolveTypecheckConcurrency("0", 10), 2);
    assert.equal(resolveTypecheckConcurrency("-2", 10), 2);
    assert.equal(resolveTypecheckConcurrency("abc", 10), 2);
    assert.ok(resolveTypecheckConcurrency(undefined, 0) >= 1);
  });

  test("a malformed concurrency override falls back instead of parsing a prefix", () => {
    for (const raw of [
      "4x",
      "2gb",
      "3 workers",
      "1.9",
      "1e3",
      "0x4",
      "+4",
      "5,",
      "--4",
    ]) {
      assert.equal(
        resolveTypecheckConcurrency(raw, 10),
        2,
        `DESKTOP_TYPECHECK_CONCURRENCY="${raw}" is not a whole positive integer and must fall back to the default, not to its numeric prefix`
      );
    }
    assert.equal(resolveTypecheckConcurrency("000", 10), 2);
    assert.equal(resolveTypecheckConcurrency("4", 10), 4);
    assert.equal(resolveTypecheckConcurrency("003", 10), 3);
  });
});
