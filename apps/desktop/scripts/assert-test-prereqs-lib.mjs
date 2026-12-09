// @ts-check

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { GENERATED_CLIENT_OUTPUTS } from "./generate-prisma-client-lib.mjs";

const DESKTOP_DIR = "apps/desktop";

const GENERATED_CLIENT_DIR = "src/main/database/generated";

const WORKSPACE_ROOTS = ["apps", "packages"];

const BUILD_OUTPUT_TARGET = /^\.\/([^/]*dist[^/]*)\//;

/**
 * The gitignored modules `prebuild` and `db:generate` write inside apps/desktop,
 * each with the script that produces it. Repo-relative and POSIX-separated, the
 * same convention as {@link dependencyBuildPrerequisites}, so one refusal
 * message can list both halves without the reader having to know which base
 * each line is relative to.
 *
 * `test/assert-test-prereqs.test.ts` pins that every entry here is
 * untracked-and-ignored, so a file that becomes committed cannot stay on this
 * list as an assertion that is always satisfied.
 *
 * @type {ReadonlyArray<{ file: string, producedBy: string }>}
 */
export const GENERATED_PREREQUISITES = [
  {
    file: `${DESKTOP_DIR}/src/shared/build-info.ts`,
    producedBy: "prebuild (scripts/write-build-info.mjs)",
  },
  {
    file: `${DESKTOP_DIR}/src/main/database/migration/migrations-manifest.ts`,
    producedBy: "prebuild (scripts/generate-migrations-manifest.mjs)",
  },
  {
    file: `${DESKTOP_DIR}/src/main/docs-help/docs-bundle-manifest.ts`,
    producedBy: "prebuild (scripts/generate-docs-bundle-manifest.mjs)",
  },
  ...GENERATED_CLIENT_OUTPUTS.map((output) => ({
    file: `${DESKTOP_DIR}/${GENERATED_CLIENT_DIR}/${output}`,
    producedBy: "db:generate (scripts/generate-prisma-client.mjs)",
  })),
];

function readManifest(manifestPath) {
  try {
    return JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    return;
  }
}

function exportTargets(node, into) {
  if (typeof node === "string") {
    into.add(node);
    return;
  }
  if (node === null || typeof node !== "object") {
    return;
  }
  for (const value of Object.values(node)) {
    exportTargets(value, into);
  }
}

function workspaceMembers(repoRoot) {
  const byName = new Map();
  for (const root of WORKSPACE_ROOTS) {
    let entries = [];
    try {
      entries = readdirSync(path.join(repoRoot, root));
    } catch {
      continue;
    }
    for (const entry of entries) {
      const directory = `${root}/${entry}`;
      const manifest = readManifest(
        path.join(repoRoot, root, entry, "package.json")
      );
      if (typeof manifest?.name === "string" && !byName.has(manifest.name)) {
        byName.set(manifest.name, directory);
      }
    }
  }
  return byName;
}

/**
 * The build-output directories `build:deps` must have produced, derived from the
 * resolution contract rather than assumed.
 *
 * A workspace dependency of apps/desktop earns an entry only when its own
 * manifest resolves at least one import through a build directory — an
 * `exports`, `main`, `module` or `types` target under `./dist/`. The dependency
 * that resolves through `./src/*.ts` needs no build and gets no entry, which is
 * why this returns one package today and not five.
 *
 * The DIRECTORY is the sentinel, not the individual emitted files: this gate
 * answers "did `build:deps` run", and pinning a file the emitter's config could
 * legitimately rename is how a gate starts failing lanes that are fine.
 *
 * @param {string} repoRoot Absolute path to the repository root.
 * @returns {ReadonlyArray<{ file: string, producedBy: string }>} Repo-relative,
 *   POSIX-separated, sorted so the message is stable.
 */
export function dependencyBuildPrerequisites(repoRoot) {
  const desktop = readManifest(
    path.join(repoRoot, "apps", "desktop", "package.json")
  );
  const declared = {
    ...(desktop?.dependencies ?? {}),
    ...(desktop?.devDependencies ?? {}),
  };
  const members = workspaceMembers(repoRoot);
  const prerequisites = new Map();

  for (const [name, range] of Object.entries(declared)) {
    if (!String(range).startsWith("workspace:")) {
      continue;
    }
    const directory = members.get(name);
    if (directory === undefined) {
      continue;
    }
    const manifest = readManifest(
      path.join(repoRoot, ...directory.split("/"), "package.json")
    );
    if (manifest === undefined) {
      continue;
    }
    const targets = new Set();
    exportTargets(manifest.exports, targets);
    for (const field of ["main", "module", "types"]) {
      exportTargets(manifest[field], targets);
    }
    for (const target of targets) {
      const outputRoot = BUILD_OUTPUT_TARGET.exec(target)?.[1];
      if (outputRoot === undefined) {
        continue;
      }
      const file = `${directory}/${outputRoot}`;
      prerequisites.set(file, {
        file,
        producedBy: `build:deps (turbo build --filter=${name})`,
      });
    }
  }

  return [...prerequisites.values()].sort((a, b) =>
    a.file.localeCompare(b.file)
  );
}

/**
 * Everything `build:prereqs` must have produced, repo-relative, in the order the
 * refusal should read: desktop's own generated modules, then its dependencies'
 * build output.
 *
 * @param {string} repoRoot Absolute path to the repository root.
 * @returns {ReadonlyArray<{ file: string, producedBy: string }>}
 */
export function allPrerequisites(repoRoot) {
  return [
    ...GENERATED_PREREQUISITES,
    ...dependencyBuildPrerequisites(repoRoot),
  ];
}

/**
 * Which of {@link allPrerequisites} are absent from `desktopDir`'s repository.
 *
 * Takes `apps/desktop` rather than the repo root so the entrypoint's argument
 * and every caller stay unchanged; the repo root is two levels up, which is
 * where `build:deps` writes the half of the answer that is not in-package.
 *
 * @param {string} desktopDir Absolute path to `apps/desktop`.
 * @returns {ReadonlyArray<{ file: string, producedBy: string }>} In list order.
 */
export function missingPrerequisites(desktopDir) {
  const repoRoot = path.join(desktopDir, "..", "..");
  return allPrerequisites(repoRoot).filter(
    (prerequisite) =>
      !existsSync(path.join(repoRoot, ...prerequisite.file.split("/")))
  );
}

/**
 * The refusal message for `desktopDir`, or `undefined` when the suite may run.
 *
 * Returned rather than thrown so the decision is drivable from a test without a
 * subprocess, and so the entrypoint owns the exit code.
 *
 * @param {string} desktopDir Absolute path to `apps/desktop`.
 * @returns {string | undefined}
 */
export function prerequisiteProblem(desktopDir) {
  const missing = missingPrerequisites(desktopDir);
  if (missing.length === 0) {
    return;
  }
  const lines = missing.map(
    (prerequisite) => `  - ${prerequisite.file}  (${prerequisite.producedBy})`
  );
  return [
    `[assert-test-prereqs] ${missing.length} module(s) the desktop main-process suite imports do not exist:`,
    ...lines,
    "[assert-test-prereqs] Run `pnpm --filter desktop run build:prereqs` first. `test:preflight` is not",
    "[assert-test-prereqs] enough — it runs `prebuild` and `db:generate` but not `build:deps`. Without",
    "[assert-test-prereqs] all three the suite fails at COLLECTION, once per importing file, and the",
    "[assert-test-prereqs] reporter renders each one as `(0 test)` — a red run that reads like a suite",
    "[assert-test-prereqs] with nothing in it.",
  ].join("\n");
}
