import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readTurboConfig as readTurboConfigFile } from "../../../scripts/lint/read-turbo-config";
import prototypesNextConfig from "../../prototypes/next.config";
import { storybookModuleAliases } from "../.storybook/module-aliases";
import {
  STORYBOOK_DIR,
  storybookConfigReadPaths,
  storybookStoryPatterns,
} from "./helpers/storybook-config-source";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "../..");
const PROTOTYPES_ROOT = path.join(REPO_ROOT, "apps/prototypes");

const HOSTED_OUTPUT_DIR = "public/storybook";
const EXPECTED_IGNORE_COMMAND = "node scripts/skip-ci.js";
const STORYBOOK_BUILD_OUTPUT = "storybook-static/**";
const HOSTED_COPY_INVOCATION = "node scripts/copy-hosted-storybook.mjs";
const STORYBOOK_BUILD_COMMAND = "storybook build";
const STORYBOOK_PACKAGE_FILTER = "--filter storybook";
const NEXT_BUILD = "next build";
const HOSTED_ENTRY_PATH = "/storybook";
const HOSTED_INDEX_PATH = "/storybook/index.html";
const DESKTOP_SOURCE_INPUT = "$TURBO_ROOT$/apps/desktop/src/**";
const APP_SOURCE_INPUT = "$TURBO_ROOT$/apps/app/**";
const TURBO_ROOT = "$TURBO_ROOT$/";
const RECURSIVE_GLOB = "/**";
const GLOB_SEGMENT = /[*?{[(!@]/;
const STORYBOOK_BUILD_SCRIPT = `NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=3072" ${STORYBOOK_BUILD_COMMAND}`;

type VercelConfig = {
  framework?: string | null;
  ignoreCommand?: string;
  outputDirectory?: string;
  installCommand?: string;
  buildCommand?: string;
};

type PackageJson = { scripts?: Record<string, string> };

type TurboConfig = {
  tasks?: Record<
    string,
    { dependsOn?: string[]; inputs?: string[]; outputs?: string[] }
  >;
};

describe("hosted Storybook wiring", () => {
  it("carries no standalone-project config — that path is decommissioned", () => {
    const config = readVercelConfig(APP_ROOT);

    expect(config.framework).toBeUndefined();
    expect(config.outputDirectory).toBeUndefined();
    expect(config.installCommand).toBeUndefined();
    expect(config.buildCommand).toBeUndefined();
  });

  it("keeps the one key its siblings do share", () => {
    expect(readVercelConfig(APP_ROOT).ignoreCommand).toBe(
      EXPECTED_IGNORE_COMMAND
    );
    expect(readVercelConfig(PROTOTYPES_ROOT).ignoreCommand).toBe(
      EXPECTED_IGNORE_COMMAND
    );
  });

  it("has the prototypes build copy it in before next build collects public/", () => {
    const build = readPackageJson(PROTOTYPES_ROOT).scripts?.build ?? "";

    expect(build).toContain(HOSTED_COPY_INVOCATION);
    expect(build.indexOf(HOSTED_COPY_INVOCATION)).toBeLessThan(
      build.indexOf(NEXT_BUILD)
    );
  });

  it("runs Storybook once per deploy — prototypes copies, it does not build", () => {
    const build = readPackageJson(PROTOTYPES_ROOT).scripts?.build ?? "";

    expect(build).not.toContain(STORYBOOK_BUILD_COMMAND);
    expect(build).not.toContain(STORYBOOK_PACKAGE_FILTER);
  });

  it("pins the V8 heap ceiling of the Storybook build script", () => {
    expect(readPackageJson(APP_ROOT).scripts?.build).toBe(
      STORYBOOK_BUILD_SCRIPT
    );
  });

  it("caches what the copy reads, so a storybook#build cache hit restores it", () => {
    expect(readTurboConfig().tasks?.["storybook#build"]?.outputs).toContain(
      STORYBOOK_BUILD_OUTPUT
    );
  });

  it("caches the hosted output alongside the Next build", () => {
    const task = readTurboConfig().tasks?.["prototypes#build"];

    expect(task?.outputs).toContain(`${HOSTED_OUTPUT_DIR}/**`);
  });

  it("brings this app's own source into the prototypes build hash", () => {
    expect(readTurboConfig().tasks?.["prototypes#build"]?.dependsOn).toContain(
      "storybook#build"
    );
  });

  it("hashes what the Storybook build reads outside its own package", () => {
    expect(readTurboConfig().tasks?.["storybook#build"]?.inputs).toEqual(
      expect.arrayContaining([DESKTOP_SOURCE_INPUT, APP_SOURCE_INPUT])
    );
  });

  it("hashes every alias target, static dir and story root the build reads", () => {
    const hashed = (readTurboConfig().tasks?.["storybook#build"]?.inputs ?? [])
      .filter(
        (input) =>
          input.startsWith(TURBO_ROOT) && input.endsWith(RECURSIVE_GLOB)
      )
      .map((input) => input.slice(TURBO_ROOT.length, -RECURSIVE_GLOB.length));
    const read = [
      ...Object.values(storybookModuleAliases(REPO_ROOT)),
      ...storybookConfigReadPaths(),
      ...storybookStoryPatterns().map((pattern) =>
        globBase(path.resolve(STORYBOOK_DIR, pattern))
      ),
    ].map((absolute) => path.relative(REPO_ROOT, absolute));

    expect(read).toEqual(
      expect.arrayContaining([
        "packages",
        "apps/app/vitest-mocks/posthog-next.tsx",
        "apps/app/public",
        "apps/desktop/src/renderer/components",
      ])
    );
    const covered = [path.relative(REPO_ROOT, APP_ROOT), ...hashed];
    expect(
      read.filter((root) => !covered.some((dir) => isWithin(root, dir)))
    ).toEqual([]);
  });

  it("routes the hosted entry path by redirect, not rewrite", async () => {
    const redirects = (await prototypesNextConfig.redirects?.()) ?? [];

    expect(
      redirects.find((entry) => entry.source === HOSTED_ENTRY_PATH)
    ).toEqual({
      destination: HOSTED_INDEX_PATH,
      permanent: false,
      source: HOSTED_ENTRY_PATH,
    });
    expect(prototypesNextConfig.rewrites).toBeUndefined();
  });

  it("keeps the generated build untracked", () => {
    const ignored = readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8")
      .split("\n")
      .map((line) => line.trim());

    expect(ignored).toContain(`/apps/prototypes/${HOSTED_OUTPUT_DIR}/`);
  });
});

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

function readVercelConfig(appRoot: string): VercelConfig {
  return readJson<VercelConfig>(path.join(appRoot, "vercel.json"));
}

function readPackageJson(appRoot: string): PackageJson {
  return readJson<PackageJson>(path.join(appRoot, "package.json"));
}

function readTurboConfig(): TurboConfig {
  return readTurboConfigFile<TurboConfig>(path.join(REPO_ROOT, "turbo.json"));
}

function isWithin(root: string, dir: string): boolean {
  return root === dir || root.startsWith(`${dir}/`);
}

function globBase(pattern: string): string {
  const segments = pattern.split("/");
  const firstGlob = segments.findIndex((segment) => GLOB_SEGMENT.test(segment));
  return firstGlob === -1 ? pattern : segments.slice(0, firstGlob).join("/");
}
