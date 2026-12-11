import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAvailableTranspilers } from "dependency-cruiser";
import { test } from "vitest";
import {
  checkModuleFloor,
  checkTypeScriptVisible,
  formatViolations,
  MODULE_FLOOR,
  REQUIRED_TRANSPILER,
} from "../scripts/assert-design-system-boundary-lib.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(testDir, "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const BARE_DEPCRUISE = /(?:^|[\s&|;`/])(?:npx\s+)?depcruise\s+\S/m;
const CONFIG_PATH = path.join(
  desktopRoot,
  "scripts",
  "dependency-cruiser.config.cjs"
);
const BOOT_RULE = "boot-no-design-system-runtime";

const NAMES_THE_REMEDY = /packageExtensions/;
const NAMES_THE_CONSEQUENCE = /inspect NOTHING/;
const NAMES_THE_MISSING_SLOT = /no "typescript" transpiler slot/;
const NAMES_ZERO_MODULES = /ZERO modules/;
const NAMES_INSPECTED_NOTHING = /inspected nothing/;
const NAMES_THE_FLOOR = /below the floor/;
const FORBIDS_LOWERING_THE_FLOOR = /Do NOT lower this floor/;
const RENDERS_THE_INTERMEDIATE_HOP = /src\/main\/agent-sync\/lane\.ts/;
const RENDERS_THE_RULE_NAME = new RegExp(BOOT_RULE);
const RUNS_THE_GUARDED_SCRIPT = /scripts\/assert-design-system-boundary\.mjs/;
const RUNS_A_BARE_DEPCRUISE = /(^|\s)depcruise\s/;
const RUNS_THE_BOUNDARY_GATE = /assert:design-system-boundary/;
const RUNS_PREFLIGHT = /test:preflight/;
const CI_RUNS_PREFLIGHT = /--filter desktop run test:preflight/;
const BLOCKING_VIOLATIONS = /blocking dependency violations/;
const NO_VIOLATIONS_FOUND = /no dependency violations found/;
const PASSES_NO_ARGUMENTS = /assert-design-system-boundary\.mjs\s*$/;

const AVAILABLE_TYPESCRIPT = {
  name: REQUIRED_TRANSPILER,
  version: ">=2.0.0 <7.0.0",
  available: true,
  currentVersion: "typescript@6.0.3",
};

test("the gate refuses when dependency-cruiser cannot see TypeScript", () => {
  const verdict = checkTypeScriptVisible([
    { ...AVAILABLE_TYPESCRIPT, available: false, currentVersion: "-" },
  ]);

  assert.equal(verdict.ok, false);
  assert.match(String(verdict.reason), NAMES_THE_REMEDY);
  assert.match(String(verdict.reason), NAMES_THE_CONSEQUENCE);
});

test("the gate refuses when the TypeScript slot is gone entirely", () => {
  const verdict = checkTypeScriptVisible([
    {
      name: "javascript",
      version: "*",
      available: true,
      currentVersion: "a@1",
    },
  ]);

  assert.equal(verdict.ok, false);
  assert.match(String(verdict.reason), NAMES_THE_MISSING_SLOT);
});

test("the gate accepts an in-range TypeScript", () => {
  assert.deepEqual(checkTypeScriptVisible([AVAILABLE_TYPESCRIPT]), {
    ok: true,
  });
});

test("the gate refuses a cruise that inspected NOTHING", () => {
  const verdict = checkModuleFloor(0);

  assert.equal(verdict.ok, false);
  assert.match(String(verdict.reason), NAMES_ZERO_MODULES);
  assert.match(String(verdict.reason), NAMES_INSPECTED_NOTHING);
});

test("the gate refuses a partially-gathered graph, and forbids lowering the floor", () => {
  const verdict = checkModuleFloor(MODULE_FLOOR - 1);

  assert.equal(verdict.ok, false);
  assert.match(String(verdict.reason), NAMES_THE_FLOOR);
  assert.match(String(verdict.reason), FORBIDS_LOWERING_THE_FLOOR);
});

test("the gate accepts a four-figure module count", () => {
  assert.deepEqual(checkModuleFloor(MODULE_FLOOR), { ok: true });
  assert.deepEqual(checkModuleFloor(2259), { ok: true });
});

test("a reported violation names the hops, not just the endpoints", () => {
  const rendered = formatViolations([
    {
      rule: { name: BOOT_RULE },
      from: "src/main/app.ts",
      to: "src/main/database/store.ts",
      via: [
        { name: "src/main/agent-sync/lane.ts" },
        { name: "src/main/database/store.ts" },
      ],
    },
  ]);

  assert.match(rendered, RENDERS_THE_INTERMEDIATE_HOP);
  assert.match(rendered, RENDERS_THE_RULE_NAME);
});

test("dependency-cruiser can see TypeScript in this install", () => {
  const verdict = checkTypeScriptVisible(getAvailableTranspilers());

  assert.equal(verdict.ok, true, verdict.reason);
});

test("the config's reachable rules fire on a TRANSITIVE boot-path violation", () => {
  const fixture = mkdtempSync(path.join(tmpdir(), "ds-boundary-gate-"));
  try {
    const write = (relativePath: string, contents: string): void => {
      const absolute = path.join(fixture, relativePath);
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, contents);
    };
    write(
      "tsconfig.json",
      '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","target":"esnext"}}\n'
    );
    write(
      "src/main/app.ts",
      'import { l } from "./agent-sync/lane.js";\nexport const a = l;\n'
    );
    write(
      "src/main/agent-sync/lane.ts",
      'import { s } from "../database/store.js";\nexport const l = s;\n'
    );
    write("src/main/database/store.ts", "export const s = 1;\n");

    const report = JSON.parse(
      execFileSync(
        process.execPath,
        [
          depcruiseBin(),
          "src",
          "--config",
          CONFIG_PATH,
          "--output-type",
          "json",
        ],
        { cwd: fixture, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
      )
    );

    const violation = report.summary.violations.find(
      (candidate: { rule: { name: string } }) =>
        candidate.rule.name === BOOT_RULE
    );
    assert.ok(
      violation,
      `${BOOT_RULE} did not fire on a graph built to violate it; the reachable rules are not live. Cruised ${report.summary.totalCruised} modules, violations: ${JSON.stringify(report.summary.violations)}`
    );
    assert.equal(violation.from, "src/main/app.ts");
    assert.equal(violation.to, "src/main/database/store.ts");
    assert.ok(
      violation.via.some(
        (hop: { name: string }) => hop.name === "src/main/agent-sync/lane.ts"
      ),
      `expected a transitive hop through the sync lane; via was ${JSON.stringify(violation.via)}`
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("the gate ENTRYPOINT exits non-zero when the cruise inspected too little", () => {
  const fixture = writeBoundaryFixture();
  try {
    const result = runGateEntrypoint(fixture, []);

    assert.notEqual(
      result.status,
      0,
      `the gate must refuse a 3-module cruise; it exited ${result.status}\n${result.stderr}`
    );
    assert.match(result.stderr, NAMES_THE_FLOOR);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("the gate ENTRYPOINT exits non-zero on a real boundary violation", () => {
  const fixture = writeBoundaryFixture();
  try {
    const result = runGateEntrypoint(fixture, ["--floor", "1"]);

    assert.notEqual(
      result.status,
      0,
      `the gate must refuse a boot-path violation; it exited ${result.status}\n${result.stdout}`
    );
    assert.match(result.stderr, RENDERS_THE_RULE_NAME);
    assert.match(result.stderr, BLOCKING_VIOLATIONS);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("the gate ENTRYPOINT exits zero on a clean graph", () => {
  const fixture = writeBoundaryFixture({ violating: false });
  try {
    const result = runGateEntrypoint(fixture, ["--floor", "1"]);

    assert.equal(
      result.status,
      0,
      `a clean graph must pass; got ${result.status}\n${result.stderr}`
    );
    assert.match(result.stdout, NO_VIOLATIONS_FOUND);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("the package script runs the guarded gate, not a bare depcruise", () => {
  const require = createRequire(import.meta.url);
  const manifest = require("../package.json");
  const script: string = manifest.scripts["assert:design-system-boundary"];

  assert.match(script, RUNS_THE_GUARDED_SCRIPT);
  assert.doesNotMatch(
    script,
    RUNS_A_BARE_DEPCRUISE,
    "the gate must go through assert-design-system-boundary.mjs, which asserts the module floor; a bare depcruise cannot report that it inspected nothing"
  );
  assert.match(
    script,
    PASSES_NO_ARGUMENTS,
    "the production gate must run with no arguments, so its target, config, and module floor are always the defaults"
  );
});

test("every call site reaches the gate through the guarded package script", () => {
  const require = createRequire(import.meta.url);
  const manifest = require("../package.json");

  assert.match(manifest.scripts["test:preflight"], RUNS_THE_BOUNDARY_GATE);
  assert.match(manifest.scripts.test, RUNS_PREFLIGHT);

  const lintStaged = readFileSync(
    path.join(repoRoot, "lint-staged.config.js"),
    "utf8"
  );
  assert.match(lintStaged, RUNS_THE_BOUNDARY_GATE);

  assert.match(workflowCommands("pr-test.yml"), CI_RUNS_PREFLIGHT);
});

test("no workflow or hook bypasses the gate with a bare depcruise", () => {
  const workflowDir = path.join(repoRoot, ".github", "workflows");
  const surfaces = readdirSync(workflowDir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .map((name) => path.join(workflowDir, name));
  surfaces.push(path.join(repoRoot, "lint-staged.config.js"));

  const offenders = surfaces.filter((surface) =>
    BARE_DEPCRUISE.test(stripComments(readFileSync(surface, "utf8")))
  );

  assert.deepEqual(
    offenders.map((surface) => path.relative(repoRoot, surface)),
    [],
    "these surfaces invoke depcruise directly, so they cruise without the module-floor guard and can pass while inspecting nothing"
  );
});

function writeBoundaryFixture({ violating = true } = {}): string {
  const fixture = mkdtempSync(path.join(tmpdir(), "ds-boundary-gate-"));
  const write = (relativePath: string, contents: string): void => {
    const absolute = path.join(fixture, relativePath);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents);
  };
  write(
    "tsconfig.json",
    '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","target":"esnext"}}\n'
  );
  write(
    "src/main/app.ts",
    'import { l } from "./agent-sync/lane.js";\nexport const a = l;\n'
  );
  if (violating) {
    write(
      "src/main/agent-sync/lane.ts",
      'import { s } from "../database/store.js";\nexport const l = s;\n'
    );
    write("src/main/database/store.ts", "export const s = 1;\n");
  } else {
    write("src/main/agent-sync/lane.ts", "export const l = 1;\n");
  }
  return fixture;
}

function runGateEntrypoint(
  fixture: string,
  extraArgs: readonly string[]
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(
    process.execPath,
    [
      path.join(desktopRoot, "scripts", "assert-design-system-boundary.mjs"),
      "--cwd",
      fixture,
      "--config",
      CONFIG_PATH,
      ...extraArgs,
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function stripComments(contents: string): string {
  return contents
    .split("\n")
    .filter((line) => {
      const trimmed = line.trimStart();
      return !(trimmed.startsWith("#") || trimmed.startsWith("//"));
    })
    .join("\n");
}

function workflowCommands(fileName: string): string {
  return stripComments(
    readFileSync(path.join(repoRoot, ".github", "workflows", fileName), "utf8")
  );
}

function depcruiseBin(): string {
  const require = createRequire(import.meta.url);
  let directory = path.dirname(
    fileURLToPath(import.meta.resolve("dependency-cruiser"))
  );
  while (directory !== path.dirname(directory)) {
    try {
      const manifest = require(path.join(directory, "package.json"));
      if (manifest.name === "dependency-cruiser") {
        return path.join(directory, manifest.bin.depcruise);
      }
    } catch {}
    directory = path.dirname(directory);
  }
  throw new Error("could not locate the dependency-cruiser package");
}
