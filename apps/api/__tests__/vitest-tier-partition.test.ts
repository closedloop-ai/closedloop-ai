import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";

const TEST_FILE_PATTERN = /\.test\.tsx?$/;
const INTEGRATION_SUFFIX_PATTERN = /\.integration\.test\.ts$/;
const IGNORED_DIRECTORY_PATTERN = /^(?:node_modules|dist|\.next|\.turbo)$/;

const PERMITTED_UNIT_COMPATIBILITY_OVERLAP = ["__tests__/health.test.ts"];

const TIER_CONFIG_FILES = [
  "vitest.config.mts",
  "vitest.config.compatibility.mts",
  "vitest.config.integration.mts",
];

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..", "..");
const RESOLVE_TIMEOUT_MS = 60_000;
const VITEST_DEFAULT_TIMEOUT_MS = 5000;
const INTEGRATION_TIER_MAX_TIMEOUT_MS = 30_000;

type ResolvedTier = {
  files: string[];
  globalSetup: string[];
  setupFiles: string[];
  testTimeout: number | undefined;
  hookTimeout: number | undefined;
};

async function resolveTier(
  configFileName: string,
  root: string = APP_ROOT
): Promise<ResolvedTier> {
  const vitest = await createVitest("test", {
    watch: false,
    run: true,
    root,
    ...(root === APP_ROOT ? {} : { dir: APP_ROOT }),
    config: path.join(APP_ROOT, configFileName),
  });
  try {
    const specifications = await vitest.globTestSpecifications();
    const unique = new Set(
      specifications.map((specification) =>
        path.relative(APP_ROOT, specification.moduleId)
      )
    );
    return {
      files: [...unique].sort(),
      globalSetup: [...vitest.config.globalSetup],
      setupFiles: [...vitest.config.setupFiles],
      testTimeout: vitest.config.testTimeout,
      hookTimeout: vitest.config.hookTimeout,
    };
  } finally {
    await vitest.close();
  }
}

async function collectedFiles(configFileName: string): Promise<string[]> {
  return (await resolveTier(configFileName)).files;
}

async function testFilesOnDisk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORY_PATTERN.test(entry.name)) {
        found.push(...(await testFilesOnDisk(absolute)));
      }
      continue;
    }
    if (TEST_FILE_PATTERN.test(entry.name)) {
      found.push(path.relative(APP_ROOT, absolute));
    }
  }
  return found;
}

describe("apps/api Vitest tier partition (ISS-7168)", () => {
  it(
    "assigns every suite on disk to exactly one tier, with the DB-backed suffix in the integration tier",
    async () => {
      const [unit, integrationTier, compatibility, onDisk] = await Promise.all([
        collectedFiles("vitest.config.mts"),
        resolveTier("vitest.config.integration.mts"),
        collectedFiles("vitest.config.compatibility.mts"),
        testFilesOnDisk(APP_ROOT),
      ]);
      const integration = integrationTier.files;

      expect(integrationTier.testTimeout).toBeGreaterThan(
        VITEST_DEFAULT_TIMEOUT_MS
      );
      expect(integrationTier.hookTimeout).toBeGreaterThan(
        VITEST_DEFAULT_TIMEOUT_MS
      );
      expect(integrationTier.testTimeout).toBeLessThanOrEqual(
        INTEGRATION_TIER_MAX_TIMEOUT_MS
      );
      expect(integrationTier.hookTimeout).toBeLessThanOrEqual(
        INTEGRATION_TIER_MAX_TIMEOUT_MS
      );

      const suffixed = onDisk
        .filter((file) => INTEGRATION_SUFFIX_PATTERN.test(file))
        .sort();
      expect(suffixed.length).toBeGreaterThan(0);
      expect(integration).toEqual(expect.arrayContaining(suffixed));

      const suffixedInUnit = unit.filter((file) =>
        INTEGRATION_SUFFIX_PATTERN.test(file)
      );
      expect(suffixedInUnit).toEqual([]);

      const integrationSet = new Set(integration);
      expect(unit.filter((file) => integrationSet.has(file))).toEqual([]);

      const compatibilitySet = new Set(compatibility);
      expect(integration.filter((file) => compatibilitySet.has(file))).toEqual(
        []
      );
      expect(unit.filter((file) => compatibilitySet.has(file))).toEqual(
        PERMITTED_UNIT_COMPATIBILITY_OVERLAP
      );

      const collected = new Set([...unit, ...integration, ...compatibility]);
      const orphans = onDisk.filter((file) => !collected.has(file)).sort();
      expect(orphans).toEqual([]);
    },
    RESOLVE_TIMEOUT_MS
  );

  it.each(TIER_CONFIG_FILES)(
    "resolves %s identically from the repo root, so `pnpm mutation` sees the same suite",
    async (configFileName) => {
      const [fromApp, fromRepoRoot] = await Promise.all([
        resolveTier(configFileName),
        resolveTier(configFileName, REPO_ROOT),
      ]);

      expect(fromRepoRoot.setupFiles.length).toBeGreaterThan(0);
      for (const setupFile of fromRepoRoot.setupFiles) {
        expect(existsSync(setupFile)).toBe(true);
      }
      expect(fromRepoRoot.setupFiles).toEqual(fromApp.setupFiles);
      expect(fromRepoRoot.globalSetup).toEqual(fromApp.globalSetup);
      expect(fromRepoRoot.files).toEqual(fromApp.files);
      expect(fromRepoRoot.files.length).toBeGreaterThan(0);
    },
    RESOLVE_TIMEOUT_MS
  );

  it(
    "clones a database per worker and points each worker at its own",
    async () => {
      const integration = await resolveTier("vitest.config.integration.mts");

      expect(integration.globalSetup).toEqual([
        path.join(
          APP_ROOT,
          "__tests__/support/integration/worker-databases.ts"
        ),
      ]);
      expect(integration.setupFiles).toEqual([
        path.join(APP_ROOT, "__tests__/setup.ts"),
        path.join(
          APP_ROOT,
          "__tests__/support/integration/worker-database.setup.ts"
        ),
        path.join(
          APP_ROOT,
          "__tests__/support/integration/stored-value-marks.setup.ts"
        ),
      ]);
    },
    RESOLVE_TIMEOUT_MS
  );
});
