import assert from "node:assert/strict";
import os from "node:os";
import { describe, test } from "vitest";
import {
  isPathAtOrUnder,
  validateSandboxBaseDirectory,
} from "../src/shared/sandbox-policy.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const { makeSandboxRootTempDir } = createTempDirManager("temp-dir-helper-");

describe("makeSandboxRootTempDir", () => {
  test("mints nothing inside the operator's home directory", () => {
    const dir = makeSandboxRootTempDir("outside-home-");

    assert.equal(isPathAtOrUnder(dir, os.homedir()), false);
  });

  test("mints a root the sandbox policy persists unchanged", () => {
    const dir = makeSandboxRootTempDir("accepted-root-");

    assert.equal(validateSandboxBaseDirectory(dir), dir);
  });
});
