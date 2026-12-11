import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, it } from "vitest";
import {
  DESKTOP_TEST_STRICT_ENV,
  HERMETIC_GIT_ENV,
  hermeticGitEnv,
} from "../scripts/hermetic-git-env.mjs";
import { initGitRepoWithOrigin } from "./attribution-test-helpers.js";
import {
  createRepoWithOrigin,
  remoteBranchSha,
} from "./helpers/git-fixture.js";
import { initGitRepo } from "./symphony-test-utils.js";

const desktopDir = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const RUNNER_SCRIPT = join(desktopDir, "scripts/run-node-tests.mjs");
const STRESS_SCRIPT = join(desktopDir, "scripts/stress-node-tests.mjs");

const RUNNER_SPAWN_TIMEOUT_MS = 60_000;

const SHA_PATTERN = /^[0-9a-f]{40}$/;

const HOSTILE_DEFAULT_BRANCH = "hostile-default-branch";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { force: true, recursive: true });
  }
});

function writeHostileGlobalConfig(): {
  configPath: string;
  markerPath: string;
} {
  const dir = makeTempDir("iss5836-hostile-config-");
  const hooksDir = join(dir, "hooks");
  mkdirSync(hooksDir);
  const markerPath = join(dir, "pre-commit-ran");
  const hook = join(hooksDir, "pre-commit");
  writeFileSync(hook, `#!/bin/sh\ntouch "${markerPath}"\nexit 1\n`, "utf8");
  chmodSync(hook, 0o755);
  const configPath = join(dir, "gitconfig");
  writeFileSync(
    configPath,
    `[core]\n\thooksPath = ${hooksDir}\n[init]\n\tdefaultBranch = ${HOSTILE_DEFAULT_BRANCH}\n`,
    "utf8"
  );
  return { configPath, markerPath };
}

async function withHostileGlobalGitConfig<T>(
  configPath: string,
  body: () => T | Promise<T>
): Promise<T> {
  const previous = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = configPath;
  try {
    return await body();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, "GIT_CONFIG_GLOBAL");
    } else {
      process.env.GIT_CONFIG_GLOBAL = previous;
    }
  }
}

function readRepoBranch(repoPath: string): string {
  const result = spawnSync("git", ["symbolic-ref", "--short", "HEAD"], {
    cwd: repoPath,
    encoding: "utf8",
    env: hermeticGitEnv(),
  });
  if (result.status !== 0) {
    throw new Error(`git symbolic-ref failed in ${repoPath}: ${result.stderr}`);
  }
  return result.stdout.trim();
}

describe("hermeticGitEnv", () => {
  it("nulls both the global and the system config file", () => {
    const env = hermeticGitEnv({});
    assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(env.GIT_CONFIG_SYSTEM, "/dev/null");
  });

  it("wins over an inherited value rather than deferring to it", () => {
    const env = hermeticGitEnv({
      GIT_CONFIG_GLOBAL: "/home/dev/.gitconfig",
      GIT_CONFIG_SYSTEM: "/etc/gitconfig",
      PATH: "/usr/bin",
    });
    assert.equal(env.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(env.GIT_CONFIG_SYSTEM, "/dev/null");
    assert.equal(env.PATH, "/usr/bin");
  });

  it("does not mutate the env it was handed", () => {
    const base = { GIT_CONFIG_GLOBAL: "/home/dev/.gitconfig" };
    hermeticGitEnv(base);
    assert.equal(base.GIT_CONFIG_GLOBAL, "/home/dev/.gitconfig");
  });
});

describe("fixture git repos ignore the operator's global git config", () => {
  it("initGitRepo commits even when a global pre-commit hook rejects", async () => {
    const { configPath, markerPath } = writeHostileGlobalConfig();
    const repoPath = makeTempDir("iss5836-init-git-repo-");

    await withHostileGlobalGitConfig(configPath, async () => {
      await initGitRepo(repoPath);
    });

    assert.equal(
      existsSync(markerPath),
      false,
      "the operator's global pre-commit hook must not run inside a fixture"
    );
    assert.equal(readRepoBranch(repoPath), "main");
    assert.ok(existsSync(join(repoPath, "README.md")));
  });

  it("initGitRepo --allow-empty is hermetic on the same hook path", async () => {
    const { configPath, markerPath } = writeHostileGlobalConfig();
    const repoPath = makeTempDir("iss5836-init-git-repo-empty-");

    await withHostileGlobalGitConfig(configPath, async () => {
      await initGitRepo(repoPath, { allowEmpty: true });
    });

    assert.equal(existsSync(markerPath), false);
    assert.equal(readRepoBranch(repoPath), "main");
  });

  it("initGitRepoWithOrigin ignores a global init.defaultBranch", async () => {
    const { configPath } = writeHostileGlobalConfig();
    const repoPath = makeTempDir("iss5836-init-git-origin-");

    await withHostileGlobalGitConfig(configPath, () => {
      initGitRepoWithOrigin(repoPath, "acme/widgets");
    });

    assert.notEqual(readRepoBranch(repoPath), HOSTILE_DEFAULT_BRANCH);
  });

  it("createRepoWithOrigin clones, commits and pushes under a rejecting global pre-commit hook", async () => {
    const { configPath, markerPath } = writeHostileGlobalConfig();
    const root = makeTempDir("iss5836-create-repo-origin-");

    const created = await withHostileGlobalGitConfig(configPath, () =>
      createRepoWithOrigin(root, "widgets")
    );

    assert.equal(
      existsSync(markerPath),
      false,
      "the operator's global pre-commit hook must not run inside a fixture"
    );
    assert.match(
      await remoteBranchSha(created.originPath, "main"),
      SHA_PATTERN
    );
    assert.equal(created.fullName, "org/widgets");
  });
});

type RecordedChildEnv = Record<string, string>;

const RECORDED_ENV_KEYS = [
  ...Object.keys(HERMETIC_GIT_ENV),
  ...Object.keys(DESKTOP_TEST_STRICT_ENV),
];

function recordChildGitConfigEnv(
  script: string,
  extraEnv: NodeJS.ProcessEnv = {}
): RecordedChildEnv[] {
  const sandbox = makeTempDir("iss5836-runner-env-");
  const binDir = join(sandbox, "bin");
  mkdirSync(binDir);
  const envFile = join(sandbox, "env.txt");
  const printfArgs = RECORDED_ENV_KEYS.map((key) => `"$${key}"`).join(" ");
  writeFileSync(
    join(binDir, "pnpm"),
    `#!/bin/sh\nprintf '%s\\n' ${printfArgs} >> ${JSON.stringify(envFile)}\nexit 0\n`,
    { mode: 0o755 }
  );

  const env: NodeJS.ProcessEnv = { ...process.env, PATH: binDir, ...extraEnv };
  Reflect.deleteProperty(env, "GITHUB_STEP_SUMMARY");
  Reflect.deleteProperty(env, "NODE_TEST_SHARD");
  for (const key of RECORDED_ENV_KEYS) {
    env[key] = `hostile-${key}`;
  }

  const result = spawnSync(process.execPath, [script], {
    cwd: desktopDir,
    encoding: "utf8",
    env,
    timeout: RUNNER_SPAWN_TIMEOUT_MS,
  });
  if (result.status !== 0) {
    throw new Error(
      `${script} exited ${result.status}\n${result.stdout}\n${result.stderr}`
    );
  }

  const lines = readFileSync(envFile, "utf8").split("\n");
  if (lines.at(-1) === "") {
    lines.pop();
  }
  if (lines.length % RECORDED_ENV_KEYS.length !== 0) {
    throw new Error(
      `${script} wrote ${lines.length} lines, not a whole number of ${RECORDED_ENV_KEYS.length}-key spawns`
    );
  }
  const spawns: RecordedChildEnv[] = [];
  for (let index = 0; index < lines.length; index += RECORDED_ENV_KEYS.length) {
    spawns.push(
      Object.fromEntries(
        RECORDED_ENV_KEYS.map((key, offset) => [key, lines[index + offset]])
      )
    );
  }
  if (spawns.length === 0) {
    throw new Error(`${script} spawned nothing through the stub`);
  }
  return spawns;
}

function expectedHermeticChildEnv(): RecordedChildEnv {
  return { ...HERMETIC_GIT_ENV, ...DESKTOP_TEST_STRICT_ENV };
}

describe("both documented runners hand the test process a hermetic git env", () => {
  it("run-node-tests.mjs hands EVERY lane it spawns the whole hermetic env", () => {
    const spawns = recordChildGitConfigEnv(RUNNER_SCRIPT);
    assert.equal(spawns.length, 2, "the runner must spawn both lanes");
    for (const recorded of spawns) {
      assert.deepEqual(recorded, expectedHermeticChildEnv());
    }
  });

  it("stress-node-tests.mjs hands the spawned suite the whole hermetic env", () => {
    const [recorded] = recordChildGitConfigEnv(STRESS_SCRIPT, {
      STRESS_ITERS: "1",
    });
    assert.deepEqual(recorded, expectedHermeticChildEnv());
  });
});
