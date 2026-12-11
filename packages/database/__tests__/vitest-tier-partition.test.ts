import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";

const TEST_FILE_PATTERN = /\.test\.tsx?$/;
const IGNORED_DIRECTORY_PATTERN = /^(?:node_modules|dist|generated|\.turbo)$/;

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..");
const RESOLVE_TIMEOUT_MS = 60_000;
const VITEST_DEFAULT_TIMEOUT_MS = 5000;

type ResolvedTier = {
  files: string[];
  testTimeout: number | undefined;
  hookTimeout: number | undefined;
};

async function resolveTier(configFileName: string): Promise<ResolvedTier> {
  const vitest = await createVitest("test", {
    watch: false,
    run: true,
    root: PACKAGE_ROOT,
    config: path.join(PACKAGE_ROOT, configFileName),
  });
  try {
    const specifications = await vitest.globTestSpecifications();
    const unique = new Set(
      specifications.map((specification) =>
        path.relative(PACKAGE_ROOT, specification.moduleId)
      )
    );
    return {
      files: [...unique].sort(),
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
      found.push(path.relative(PACKAGE_ROOT, absolute));
    }
  }
  return found;
}

describe("@repo/database Vitest tier partition (ISS-7168)", () => {
  it(
    "keeps the real-Postgres suites in the integration tier only, and drops nothing",
    async () => {
      const [unit, integrationTier, onDisk] = await Promise.all([
        collectedFiles("vitest.config.ts"),
        resolveTier("vitest.config.integration.ts"),
        testFilesOnDisk(PACKAGE_ROOT),
      ]);
      const integration = integrationTier.files;

      expect(integration.length).toBeGreaterThan(0);

      expect(integrationTier.testTimeout).toBeGreaterThan(
        VITEST_DEFAULT_TIMEOUT_MS
      );
      expect(integrationTier.hookTimeout).toBeGreaterThan(
        VITEST_DEFAULT_TIMEOUT_MS
      );

      const integrationSet = new Set(integration);
      expect(unit.filter((file) => integrationSet.has(file))).toEqual([]);

      const collected = new Set([...unit, ...integration]);
      const orphans = onDisk.filter((file) => !collected.has(file)).sort();
      expect(orphans).toEqual([]);
    },
    RESOLVE_TIMEOUT_MS
  );
});
