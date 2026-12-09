import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "vitest";

import {
  allPrerequisites,
  dependencyBuildPrerequisites,
  GENERATED_PREREQUISITES,
  missingPrerequisites,
  prerequisiteProblem,
} from "../scripts/assert-test-prereqs-lib.mjs";
import { GENERATED_CLIENT_OUTPUTS } from "../scripts/generate-prisma-client-lib.mjs";

const DESKTOP_DIR = path.resolve(".");
const REPO_ROOT = path.resolve("..", "..");
const ENTRYPOINT = path.join(DESKTOP_DIR, "scripts", "assert-test-prereqs.mjs");
const MANIFEST = path.join(DESKTOP_DIR, "package.json");

const GATE_PREFIX = /^\[assert-test-prereqs]/m;
const REMEDY = /pnpm --filter desktop run build:prereqs/;
const PREFLIGHT_IS_NOT_ENOUGH = /test:preflight/;
const BUILD_DEPS = /build:deps/;
const BUILD_OUTPUT_DIR = /\/dist$/;
const FIRST_LOCAL_RUNNER =
  /\b(?:node|tsx)\s+((?:\.\/)?[\w./-]+\.(?:mjs|cjs|js|ts))\b/;
const CHILD_TIMEOUT_MS = 30_000;

type DesktopScripts = { scripts?: Record<string, string> };
type Manifest = Record<string, unknown>;

const NO_WORKSPACE_DEPS: Manifest = { name: "desktop" };

function syntheticRepo(options: {
  present?: readonly string[];
  desktopManifest?: Manifest;
  members?: Readonly<Record<string, Manifest>>;
}): string {
  const root = mkdtempSync(path.join(tmpdir(), "assert-test-prereqs-"));
  writeManifest(
    root,
    "apps/desktop",
    options.desktopManifest ?? NO_WORKSPACE_DEPS
  );
  for (const [directory, manifest] of Object.entries(options.members ?? {})) {
    writeManifest(root, directory, manifest);
  }
  for (const entry of options.present ?? []) {
    const absolute = path.join(root, ...entry.split("/"));
    if (path.extname(entry) === "") {
      mkdirSync(absolute, { recursive: true });
    } else {
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, "// generated\n");
    }
  }
  return root;
}

function writeManifest(root: string, directory: string, manifest: Manifest) {
  const absolute = path.join(root, ...directory.split("/"));
  mkdirSync(absolute, { recursive: true });
  writeFileSync(
    path.join(absolute, "package.json"),
    `${JSON.stringify(manifest)}\n`
  );
}

function desktopDirOf(repoRoot: string): string {
  return path.join(repoRoot, "apps", "desktop");
}

function runEntrypoint(desktopDir: string) {
  return spawnSync(process.execPath, [ENTRYPOINT, desktopDir], {
    encoding: "utf8",
    timeout: CHILD_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
}

function desktopScripts(): Record<string, string> {
  return (
    (JSON.parse(readFileSync(MANIFEST, "utf8")) as DesktopScripts).scripts ?? {}
  );
}

describe("the test:node prerequisite gate", () => {
  test("an unprepared tree is reported, naming every missing module", () => {
    const root = syntheticRepo({});
    try {
      assert.deepEqual(
        missingPrerequisites(desktopDirOf(root)).map((entry) => entry.file),
        GENERATED_PREREQUISITES.map((entry) => entry.file)
      );

      const problem = prerequisiteProblem(desktopDirOf(root)) ?? "";
      assert.match(problem, GATE_PREFIX);
      assert.match(problem, REMEDY);
      for (const entry of GENERATED_PREREQUISITES) {
        assert.ok(
          problem.includes(entry.file),
          `the refusal must name ${entry.file}; a count alone does not say what to look at`
        );
        assert.ok(
          problem.includes(entry.producedBy),
          `the refusal must name what produces ${entry.file}`
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a prepared tree is allowed through", () => {
    const root = syntheticRepo({
      present: GENERATED_PREREQUISITES.map((entry) => entry.file),
    });
    try {
      assert.deepEqual(missingPrerequisites(desktopDirOf(root)), []);
      assert.equal(prerequisiteProblem(desktopDirOf(root)), undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ONE missing module is enough to refuse", () => {
    for (const withheld of GENERATED_PREREQUISITES) {
      const root = syntheticRepo({
        present: GENERATED_PREREQUISITES.filter(
          (entry) => entry !== withheld
        ).map((entry) => entry.file),
      });
      try {
        assert.deepEqual(
          missingPrerequisites(desktopDirOf(root)).map((entry) => entry.file),
          [withheld.file]
        );
        assert.match(
          prerequisiteProblem(desktopDirOf(root)) ?? "",
          GATE_PREFIX
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test("every module `prisma generate` writes is a sentinel, not just the first", () => {
    const generated = GENERATED_PREREQUISITES.filter((entry) =>
      entry.producedBy.startsWith("db:generate")
    ).map((entry) => entry.file);
    assert.deepEqual(
      generated,
      GENERATED_CLIENT_OUTPUTS.map(
        (output) => `apps/desktop/src/main/database/generated/${output}`
      )
    );
    assert.ok(
      generated.length > 1,
      "one output is the bug this case was written for"
    );
  });

  test("a dependency that resolves through a build directory is a sentinel", () => {
    const root = syntheticRepo({
      desktopManifest: {
        name: "desktop",
        dependencies: {
          "@scope/built": "workspace:*",
          "@scope/from-source": "workspace:*",
          "@scope/not-a-workspace-dep": "^1.0.0",
        },
      },
      members: {
        "packages/built": {
          name: "@scope/built",
          exports: { "./thing": { import: "./dist/thing.js" } },
        },
        "packages/from-source": {
          name: "@scope/from-source",
          exports: { "./*": { default: "./src/*.ts" } },
        },
        "packages/not-a-workspace-dep": {
          name: "@scope/not-a-workspace-dep",
          main: "./dist/index.js",
        },
      },
    });
    try {
      assert.deepEqual(
        dependencyBuildPrerequisites(root).map((entry) => entry.file),
        ["packages/built/dist"],
        "only a workspace dependency that resolves an import through a build directory earns an entry"
      );
      assert.match(
        dependencyBuildPrerequisites(root)[0]?.producedBy ?? "",
        BUILD_DEPS,
        "the refusal must name the script that produces it"
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a workspace dependency with no member package earns no entry", () => {
    const root = syntheticRepo({
      desktopManifest: {
        name: "desktop",
        dependencies: {
          "@scope/built": "workspace:*",
          "@scope/missing": "workspace:*",
        },
      },
      members: {
        "packages/built": { name: "@scope/built", main: "./dist/index.js" },
      },
    });
    try {
      assert.deepEqual(
        dependencyBuildPrerequisites(root).map((entry) => entry.file),
        ["packages/built/dist"]
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a tree prepared by `test:preflight` alone is still refused", () => {
    const root = syntheticRepo({
      present: GENERATED_PREREQUISITES.map((entry) => entry.file),
      desktopManifest: {
        name: "desktop",
        dependencies: { "@scope/built": "workspace:*" },
      },
      members: {
        "packages/built": {
          name: "@scope/built",
          exports: { "./thing": { import: "./dist/thing.js" } },
        },
      },
    });
    try {
      assert.deepEqual(
        missingPrerequisites(desktopDirOf(root)).map((entry) => entry.file),
        ["packages/built/dist"],
        "`test:preflight` leaves the dependency build output absent; the gate must say so"
      );
      const problem = prerequisiteProblem(desktopDirOf(root)) ?? "";
      assert.match(problem, GATE_PREFIX);
      assert.match(
        problem,
        PREFLIGHT_IS_NOT_ENOUGH,
        "the remedy must say `test:preflight` is not enough, since that is what the caller just ran"
      );

      mkdirSync(path.join(root, "packages", "built", "dist"), {
        recursive: true,
      });
      assert.equal(prerequisiteProblem(desktopDirOf(root)), undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the entrypoint exits non-zero on an unprepared tree", () => {
    const root = syntheticRepo({});
    try {
      const result = runEntrypoint(desktopDirOf(root));
      assert.equal(
        result.error,
        undefined,
        `the gate did not exit on its own: ${result.error?.message ?? ""}`
      );
      assert.notEqual(
        result.status,
        0,
        "an unprepared tree must fail here, before ~200 anonymous collect errors"
      );
      assert.match(result.stderr, GATE_PREFIX);
      assert.match(result.stderr, REMEDY);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the entrypoint exits zero on a prepared tree", () => {
    const root = syntheticRepo({
      present: GENERATED_PREREQUISITES.map((entry) => entry.file),
    });
    try {
      const result = runEntrypoint(desktopDirOf(root));
      assert.equal(result.error, undefined);
      assert.equal(
        result.status,
        0,
        `the gate must not block a prepared tree: ${result.stderr}`
      );
      assert.equal(result.stderr, "");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("the tree this suite is running in satisfies the gate", () => {
    assert.deepEqual(
      missingPrerequisites(DESKTOP_DIR).map((entry) => entry.file),
      []
    );
  });

  test("the real tree's dependency half is non-empty and really is built output", () => {
    const derived = dependencyBuildPrerequisites(REPO_ROOT);
    assert.ok(
      derived.length > 0,
      "no workspace dependency resolves through a build directory; the derivation has stopped seeing them"
    );
    const combined = allPrerequisites(REPO_ROOT).map((entry) => entry.file);
    for (const entry of derived) {
      assert.match(entry.file, BUILD_OUTPUT_DIR);
      assert.ok(
        combined.includes(entry.file),
        `${entry.file} is derived but never reaches the gate's own list`
      );
    }
  });

  test("every sentinel is gitignored, so none is satisfied by a committed file", () => {
    const files = allPrerequisites(REPO_ROOT).map((entry) => entry.file);
    const ignored = spawnSync("git", ["check-ignore", "--stdin"], {
      cwd: REPO_ROOT,
      input: `${files.join("\n")}\n`,
      encoding: "utf8",
      timeout: CHILD_TIMEOUT_MS,
    });
    assert.equal(ignored.error, undefined);
    const reported = new Set(ignored.stdout.split("\n").filter(Boolean));
    for (const file of files) {
      assert.ok(
        reported.has(file),
        `${file} is not gitignored, so its presence says nothing about whether build:prereqs ran`
      );
    }
  });

  test("`test:node` actually runs the gate, before the runner", () => {
    const scripts = desktopScripts();
    assert.ok(
      (scripts["assert:test-prereqs"] ?? "").includes(
        "scripts/assert-test-prereqs.mjs"
      ),
      "the `assert:test-prereqs` script must run this gate"
    );

    const lane = scripts["test:node"] ?? "";
    const gateAt = lane.indexOf("assert:test-prereqs");
    const runnerAt = lane.indexOf("run-node-tests.mjs");
    assert.ok(gateAt >= 0, "`test:node` must run the prerequisite gate");
    assert.ok(runnerAt >= 0, "`test:node` must still run the suite");
    assert.ok(
      gateAt < runnerAt,
      "the gate must come first, or it reports after the wall of collect errors it exists to replace"
    );
  });

  test("the runner stays the first local runner named on the lane", () => {
    assert.equal(
      FIRST_LOCAL_RUNNER.exec(desktopScripts()["test:node"] ?? "")?.[1],
      "scripts/run-node-tests.mjs"
    );
  });
});
