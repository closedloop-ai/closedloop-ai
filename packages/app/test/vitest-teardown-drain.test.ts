import { dirname, resolve } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { drainDeferredTeardownWork } from "../../typescript-config/vitest-teardown-drain";
import { importsOf, parseSourceFileAt } from "../shared/testing/source-ast";

const DRAIN_TIMEOUT_MS = 2000;

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

const DRAIN_MODULE = resolve(
  REPO_ROOT,
  "packages/typescript-config/vitest-teardown-drain"
);

const DRAIN_SETUP_FILES = [
  "packages/app/vitest.setup.ts",
  "apps/storybook/vitest.setup.ts",
];

afterEach(() => {
  vi.useRealTimers();
});

it(
  "drains under real timers",
  async () => {
    vi.useRealTimers();

    await drainDeferredTeardownWork();

    expect(vi.isFakeTimers()).toBe(false);
  },
  DRAIN_TIMEOUT_MS
);

it(
  "drains while fake timers are installed",
  async () => {
    vi.useFakeTimers();

    await drainDeferredTeardownWork();

    expect(vi.isFakeTimers()).toBe(true);
  },
  DRAIN_TIMEOUT_MS
);

it.each(DRAIN_SETUP_FILES)("%s imports the teardown drain", (relativePath) => {
  const setupFile = resolve(REPO_ROOT, relativePath);

  const edges = importsOf(parseSourceFileAt(setupFile))
    .filter((edge) => !edge.computed)
    .map((edge) => resolve(dirname(setupFile), edge.specifier));

  expect(edges).toContain(DRAIN_MODULE);
});

afterAll(() => {
  vi.useFakeTimers();
});
