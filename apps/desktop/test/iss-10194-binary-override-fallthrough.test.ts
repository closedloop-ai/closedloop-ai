import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  DESKTOP_TEST_STRICT_ENV,
  hermeticGitEnv,
} from "../scripts/hermetic-git-env.mjs";
import {
  configureBinaryPathsResolver,
  getResolvedGitPathAsync,
  STRICT_BINARY_OVERRIDES_ENV_VAR,
} from "../src/server/operations/binary-path-overrides.js";
import {
  resetShellPathCache,
  resolveBinaryFromLoginShellSync,
  setShellPathForTest,
} from "../src/server/shell-path.js";

const UNUSABLE_OVERRIDE = path.join(os.tmpdir(), "iss-10194-no-such-git");
const STRICT_KEYS = Object.keys(DESKTOP_TEST_STRICT_ENV);
const OVERRIDE_NAMED_PATTERN = new RegExp(UNUSABLE_OVERRIDE);
const ENV_VAR_NAMED_PATTERN = new RegExp(STRICT_BINARY_OVERRIDES_ENV_VAR);
const HTTPS_REFUSED_PATTERN = /transport 'https' not allowed/;
const NOT_FOUND_PATTERN = /[Rr]epository not found/;

const tempDirs: string[] = [];
const savedEnv = new Map<string, string | undefined>();

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function stashEnv(key: string): void {
  if (!savedEnv.has(key)) {
    savedEnv.set(key, process.env[key]);
  }
}

function setEnv(key: string, value: string): void {
  stashEnv(key);
  process.env[key] = value;
}

function unsetEnv(key: string): void {
  stashEnv(key);
  Reflect.deleteProperty(process.env, key);
}

function applyStrictEnv(): void {
  unsetEnv(STRICT_BINARY_OVERRIDES_ENV_VAR);
  for (const [key, value] of Object.entries(DESKTOP_TEST_STRICT_ENV)) {
    setEnv(key, value);
  }
}

function clearStrictEnv(): void {
  unsetEnv(STRICT_BINARY_OVERRIDES_ENV_VAR);
  for (const key of STRICT_KEYS) {
    unsetEnv(key);
  }
}

function isolatedGitEnv(): NodeJS.ProcessEnv {
  return hermeticGitEnv({
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    GIT_TERMINAL_PROMPT: "0",
  });
}

afterEach(() => {
  configureBinaryPathsResolver(null);
  resetShellPathCache();
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  savedEnv.clear();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("ISS-10194 case 1: an unusable override must not degrade to the host git", () => {
  test("getResolvedGitPathAsync throws under the runner's strict env, naming the override", async () => {
    applyStrictEnv();
    configureBinaryPathsResolver(() => ({ git: UNUSABLE_OVERRIDE }));

    await assert.rejects(getResolvedGitPathAsync(), (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, OVERRIDE_NAMED_PATTERN);
      assert.match(message, ENV_VAR_NAMED_PATTERN);
      return true;
    });
  });

  test("with the strict var unset the production fallback still resolves a working git", async () => {
    clearStrictEnv();
    configureBinaryPathsResolver(() => ({ git: UNUSABLE_OVERRIDE }));

    const resolved = await getResolvedGitPathAsync();

    assert.notEqual(resolved, UNUSABLE_OVERRIDE);
    assert.equal(
      execFileSync(resolved, ["--version"], { encoding: "utf8" }).startsWith(
        "git version"
      ),
      true
    );
  });
});

describe("ISS-10194 case 3: the suite's git env refuses the network", () => {
  test("a real git clone of an https github.com url is refused locally", () => {
    const root = makeTempDir("iss10194-net-");
    const dest = path.join(root, "never-created");
    setShellPathForTest();
    const realGit = resolveBinaryFromLoginShellSync("git").path;

    let stderr = "";
    let cloneSucceeded = false;
    try {
      execFileSync(
        realGit,
        [
          "clone",
          "--",
          "https://github.com/closedloop-ai/iss-10194-never-cloned.git",
          dest,
        ],
        {
          env: isolatedGitEnv(),
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      cloneSucceeded = true;
    } catch (err) {
      stderr = String((err as { stderr?: unknown }).stderr ?? err);
    }

    assert.equal(
      cloneSucceeded,
      false,
      "the clone SUCCEEDED -- git reached github.com, so GIT_ALLOW_PROTOCOL was not applied"
    );
    assert.match(stderr, HTTPS_REFUSED_PATTERN);
    assert.doesNotMatch(stderr, NOT_FOUND_PATTERN);
    assert.equal(existsSync(dest), false);
  });

  test("the same env still clones a local bare remote", () => {
    const root = makeTempDir("iss10194-file-");
    const origin = path.join(root, "origin.git");
    const dest = path.join(root, "clone");
    const options = { env: isolatedGitEnv(), encoding: "utf8" as const };
    setShellPathForTest();
    const realGit = resolveBinaryFromLoginShellSync("git").path;

    execFileSync(realGit, ["init", "--quiet", "--bare", origin], options);
    execFileSync(realGit, ["clone", "--quiet", "--", origin, dest], options);

    assert.equal(existsSync(path.join(dest, ".git")), true);
  });
});
