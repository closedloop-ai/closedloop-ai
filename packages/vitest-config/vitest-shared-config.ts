import path from "node:path";
import type { Plugin, ViteUserConfig } from "vitest/config";
import { pinnedReporters } from "./index.ts";
import { REPO_ROOT, workspaceAliases } from "./vitest-shared-aliases.ts";

const TEST_TIMEOUT_MS = 240_000;

export const CHILD_SPAWN_TIMEOUT_MS = 180_000;

const SETUP_FILES = [
  "vitest-setup-strip-tracer.ts",
  "vitest-setup-repo-root-cwd.ts",
].map((file) => path.resolve(import.meta.dirname, file));

const AFFECTED_SUITE_SEPARATOR = /\s+/;

export function narrowedInclude(include: string[]): string[] {
  const selected = process.env.AFFECTED_SCRIPT_SUITES?.trim();
  if (!selected) {
    return include;
  }
  const own = selected
    .split(AFFECTED_SUITE_SEPARATOR)
    .filter((suite) => ownsSuite(include, suite));
  return own.length > 0 ? own : include;
}

export function scriptTierTestConfig(include: string[]): ViteUserConfig {
  return {
    root: REPO_ROOT,
    test: {
      environment: "node",
      include,
      pool: "forks",
      isolate: true,
      testTimeout: TEST_TIMEOUT_MS,
      hookTimeout: TEST_TIMEOUT_MS,
      setupFiles: SETUP_FILES,
      reporters: pinnedReporters(),
    },
    resolve: { alias: workspaceAliases },
    plugins: [suiteNarrowing()],
  };
}

function suiteNarrowing(): Plugin {
  return {
    name: "script-tier-suite-narrowing",
    config(config) {
      if (config.test?.include) {
        config.test.include = narrowedInclude(config.test.include);
      }
    },
  };
}

export function ownsSuite(include: readonly string[], suite: string): boolean {
  return include.some((declared) => path.matchesGlob(suite, declared));
}
