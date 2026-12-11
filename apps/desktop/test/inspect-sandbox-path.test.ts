import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { describe, test } from "vitest";
import { inspectSandboxPath } from "../src/main/ipc/sandbox-inspect.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const { makeTempDir } = createTempDirManager("inspect-sandbox-");

describe("inspectSandboxPath — exists flag (ISS-4577)", () => {
  test("reports exists=true for an existing directory", () => {
    const dir = makeTempDir();

    const result = inspectSandboxPath(dir);

    assert.equal(result.exists, true);
    assert.equal(result.path, dir);
  });

  test("reports exists=false for a path that does not exist on disk", () => {
    const dir = makeTempDir();
    const missing = path.join(dir, "does-not-exist");

    const result = inspectSandboxPath(missing);

    assert.equal(result.exists, false);
    assert.equal(result.path, missing);
  });

  test("expands ~ before probing existence so an existing home-relative dir is not flagged missing", () => {
    const result = inspectSandboxPath("~");

    assert.equal(result.exists, true);
    assert.equal(result.path, "~");
  });

  test("skips the existence probe (exists=undefined) for a descendant of a TCC-protected root", () => {
    const descendant = path.join(os.homedir(), "Documents", "some-nested-dir");

    const result = inspectSandboxPath(descendant);

    assert.equal(result.exists, undefined);
    assert.equal(result.path, descendant);
  });
});
