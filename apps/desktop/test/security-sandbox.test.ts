import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  SANDBOX_REQUIRED_MESSAGE,
  SANDBOX_RISKY_ROOT_MESSAGE,
} from "../src/shared/sandbox-messages.js";
import {
  buildAllowedDirectories,
  isBroadScopeRoot,
  isRiskyAllowedDirectory,
  normalizeScopePath,
  validateSandboxBaseDirectory,
} from "../src/shared/sandbox-policy.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const { makeSandboxRootTempDir } = createTempDirManager("sandbox-test-");

const tempDirs: string[] = [];

async function makeTempDir(suffix: string): Promise<string> {
  const dir = await fsp.mkdtemp(
    path.join(os.tmpdir(), `sandbox-test-${suffix}-`)
  );
  tempDirs.push(dir);
  return dir;
}

async function makeNonSystemTempDir(suffix: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join("/tmp", `sandbox-test-${suffix}-`));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

describe("FEA-4005 symlinked sandbox scope root", () => {
  test("isRiskyAllowedDirectory flags a scope root symlinked to /", async () => {
    const dir = await makeTempDir("risky-symlink");
    const link = path.join(dir, "profile-scope");
    fs.symlinkSync("/", link);
    assert.equal(isRiskyAllowedDirectory(link), true);
  });
});

describe("ISS-4577 validateSandboxBaseDirectory canonicalizes at save", () => {
  test("persists the symlink target (real dir), not the lexical alias", async () => {
    const parent = makeSandboxRootTempDir("iss4577-safe");
    const realProject = path.join(parent, "my-project");
    await fsp.mkdir(realProject, { recursive: true });
    const link = path.join(parent, "scope-link");
    fs.symlinkSync(realProject, link);

    const persisted = validateSandboxBaseDirectory(link);
    assert.equal(persisted, fs.realpathSync.native(realProject));
    assert.notEqual(persisted, link);
  });

  test("rejects a symlink that resolves to a risky root at save time", async () => {
    const dir = await makeTempDir("iss4577-risky");
    const link = path.join(dir, "scope-link");
    fs.symlinkSync("/", link);
    assert.throws(() => validateSandboxBaseDirectory(link));
  });
});

describe("buildAllowedDirectories", () => {
  test("returns single-entry array for valid sandbox", () => {
    const result = buildAllowedDirectories("/tmp/sandbox");
    assert.equal(result.length, 1);
    assert.equal(result[0], "/tmp/sandbox");
  });

  test("returns empty array for null", () => {
    assert.deepEqual(buildAllowedDirectories(null), []);
  });

  test("returns empty array for undefined", () => {
    assert.deepEqual(buildAllowedDirectories(undefined), []);
  });

  test("returns empty array for empty string", () => {
    assert.deepEqual(buildAllowedDirectories(""), []);
  });

  test("returns empty array for whitespace-only string", () => {
    assert.deepEqual(buildAllowedDirectories("   "), []);
  });

  test("expands ~ in sandbox path", () => {
    const result = buildAllowedDirectories("~/projects");
    assert.equal(result.length, 1);
    assert.equal(result[0], path.join(os.homedir(), "projects"));
  });
});

describe("normalizeScopePath", () => {
  test("trims whitespace", () => {
    assert.equal(normalizeScopePath("  /tmp/test  "), "/tmp/test");
  });

  test("returns null for falsy inputs", () => {
    assert.equal(normalizeScopePath(null), null);
    assert.equal(normalizeScopePath(undefined), null);
    assert.equal(normalizeScopePath(""), null);
  });

  test("expands tilde", () => {
    assert.equal(normalizeScopePath("~/foo"), path.join(os.homedir(), "foo"));
  });
});

describe("isRiskyAllowedDirectory blank input", () => {
  test("answers false for blank input instead of resolving it to cwd", () => {
    for (const blank of [null, undefined, "", "   "]) {
      assert.equal(
        isRiskyAllowedDirectory(blank),
        false,
        `blank input ${JSON.stringify(blank)} is absent, not risky`
      );
    }
  });
});

describe("isBroadScopeRoot", () => {
  const exactSystemRoots = [
    "/etc",
    "/private",
    "/usr",
    "/bin",
    "/sbin",
    "/var",
    "/System",
  ];

  test("answers false for blank input", () => {
    for (const blank of [null, undefined, ""]) {
      assert.equal(isBroadScopeRoot(blank), false, JSON.stringify(blank));
    }
  });

  test("answers false when trailing-slash stripping leaves nothing", () => {
    assert.equal(isBroadScopeRoot("//"), false);
    assert.equal(isBroadScopeRoot("///"), false);
  });

  test("rejects the filesystem root and each exact system root", () => {
    assert.equal(isBroadScopeRoot("/"), true);
    for (const root of exactSystemRoots) {
      assert.equal(isBroadScopeRoot(root), true, root);
      assert.equal(
        isBroadScopeRoot(`${root}/`),
        true,
        `${root} with a trailing slash is the same root`
      );
    }
  });

  test("is deliberately NARROWER than isRiskyAllowedDirectory", () => {
    const canonicalTempProject = "/private/var/folders/zz/T/my-project";
    assert.equal(
      isRiskyAllowedDirectory(canonicalTempProject),
      true,
      "persist-time policy rejects a system-prefixed scope root"
    );
    assert.equal(
      isBroadScopeRoot(canonicalTempProject),
      false,
      "enforcement must NOT deny a deep child of /private"
    );

    for (const homeScoped of [os.homedir(), "/Users", "/Users/someone"]) {
      assert.equal(
        isRiskyAllowedDirectory(homeScoped),
        true,
        `${homeScoped} is rejected at persist time`
      );
      assert.equal(
        isBroadScopeRoot(homeScoped),
        false,
        `${homeScoped} must not be denied at enforcement time`
      );
    }
  });
});

describe("validateSandboxBaseDirectory rejection messages", () => {
  test("a blank path throws the REQUIRED message, never the risky-root one", () => {
    for (const blank of [null, undefined, "", "   "]) {
      assert.throws(
        () => validateSandboxBaseDirectory(blank),
        { message: SANDBOX_REQUIRED_MESSAGE },
        `blank input ${JSON.stringify(blank)} must report "required", not "risky"`
      );
    }
  });

  test("a risky root throws the RISKY_ROOT message, never the required one", () => {
    for (const risky of [os.homedir(), "/", "/etc", "/usr/local"]) {
      assert.throws(
        () => validateSandboxBaseDirectory(risky),
        { message: SANDBOX_RISKY_ROOT_MESSAGE },
        `${risky} must report "risky root", not "required"`
      );
    }
  });

  test("a symlink resolving to / reports the risky-root message specifically", async () => {
    const dir = await makeTempDir("risky-message");
    const link = path.join(dir, "scope-link");
    fs.symlinkSync("/", link);
    assert.throws(() => validateSandboxBaseDirectory(link), {
      message: SANDBOX_RISKY_ROOT_MESSAGE,
    });
  });
});

describe("ISS-6128 fail-closed sandbox arms", () => {
  test("rejects a not-yet-created scope whose symlinked parent lands in a system tree", async () => {
    const parent = await makeNonSystemTempDir("iss6128-unborn-scope");
    const link = path.join(parent, "etc-link");
    fs.symlinkSync("/etc", link);
    const scope = path.join(link, `iss6128-scope-${randomUUID()}`);
    assert.equal(fs.existsSync(scope), false);
    assert.throws(() => validateSandboxBaseDirectory(scope), {
      message: SANDBOX_RISKY_ROOT_MESSAGE,
    });
  });
});
