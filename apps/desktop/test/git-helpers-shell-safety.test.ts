import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { configureBinaryPathsResolver } from "../src/server/operations/binary-path-overrides.js";
import { resolveRepoFullNameOutcomeAsync } from "../src/server/operations/git-helpers.js";

const CANARY_NAME = "pwn-canary";

describe("git-helpers: git path override shell safety", () => {
  const tempPathsToClean: string[] = [];

  afterEach(() => {
    configureBinaryPathsResolver(() => ({}));
    for (const p of tempPathsToClean) {
      rmSync(p, { recursive: true, force: true });
    }
    tempPathsToClean.length = 0;
  });

  test("resolveRepoFullNameOutcomeAsync honors a git binary path containing spaces", async () => {
    const tmpRoot = path.join(os.tmpdir(), `cl git async ${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    tempPathsToClean.push(tmpRoot);

    const gitPath = path.join(tmpRoot, "git");
    writeFileSync(
      gitPath,
      '#!/bin/sh\necho "git@github.com:acme/widgets.git"\n',
      { mode: 0o755 }
    );
    const repoDir = path.join(tmpRoot, "repo");
    mkdirSync(repoDir);

    configureBinaryPathsResolver(() => ({ git: gitPath }));

    const result = await resolveRepoFullNameOutcomeAsync(repoDir);
    assert.equal(result.repoFullName, "acme/widgets");
  });

  function makeInjectionFixture(prefix: string): {
    repoDir: string;
    injectedPath: string;
    ranMarker: string;
    canary: string;
  } {
    const tmpRoot = path.join(os.tmpdir(), `${prefix}${Date.now()}`);
    mkdirSync(tmpRoot, { recursive: true });
    tempPathsToClean.push(tmpRoot);
    const repoDir = path.join(tmpRoot, "repo");
    mkdirSync(repoDir);

    const ranMarker = path.join(tmpRoot, "fake-git-ran");
    const injectedPath = path.join(tmpRoot, `git;touch ${CANARY_NAME}`);
    writeFileSync(
      injectedPath,
      `#!/bin/sh\n: > ${JSON.stringify(ranMarker)}\necho "passthrough"\n`,
      { mode: 0o755 }
    );

    return {
      repoDir,
      injectedPath,
      ranMarker,
      canary: path.join(repoDir, CANARY_NAME),
    };
  }

  test("shell metacharacters in the async git override cannot inject commands", async () => {
    const { repoDir, injectedPath, ranMarker, canary } = makeInjectionFixture(
      "cl-git-async-inject-"
    );
    configureBinaryPathsResolver(() => ({ git: injectedPath }));

    await resolveRepoFullNameOutcomeAsync(repoDir);

    assert.equal(
      existsSync(ranMarker),
      true,
      "the metacharacter override never executed -- the canary assertion below would hold vacuously"
    );
    assert.equal(
      existsSync(canary),
      false,
      "canary file exists -- shell injection via async git binary path succeeded"
    );
  });
});

describe("ISS-9170 — unparseable origin remotes", () => {
  const tempDirsToClean: string[] = [];

  afterEach(() => {
    configureBinaryPathsResolver(null);
    for (const dir of tempDirsToClean.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeFakeGitScript(dir: string, body: string): string {
    const filePath = path.join(dir, "git");
    writeFileSync(filePath, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return filePath;
  }

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirsToClean.push(dir);
    return dir;
  }

  test("git-helpers: resolveRepoFullNameOutcomeAsync returns no repo when the origin remote cannot be parsed into org/repo", async () => {
    const dir = makeTempDir("gh-repo-noparse-async-");
    const gitPath = makeFakeGitScript(dir, 'echo "not-a-parseable-remote"');
    configureBinaryPathsResolver(() => ({ git: gitPath }));

    assert.equal(
      (await resolveRepoFullNameOutcomeAsync(dir)).repoFullName,
      null
    );
  });
});
