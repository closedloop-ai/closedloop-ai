import { afterAll, afterEach, beforeEach } from "vitest";
import { HERMETIC_GIT_ENV } from "../../scripts/hermetic-git-env.mjs";
import { configureBinaryPathsResolver } from "../../src/server/operations/binary-path-overrides.js";
import { resolveExecutablesOnPathSync } from "../../src/server/shell-path.js";

export function pinHermeticGitForSuite(): void {
  const saved = Object.fromEntries(
    Object.keys(HERMETIC_GIT_ENV).map((key) => [key, process.env[key]])
  );
  const gitPath = resolveExecutablesOnPathSync(
    "git",
    process.env.PATH ?? ""
  )[0];

  beforeEach(() => {
    Object.assign(process.env, HERMETIC_GIT_ENV);
    configureBinaryPathsResolver(() => ({ git: gitPath }));
  });

  afterEach(() => {
    configureBinaryPathsResolver(null);
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });
}
