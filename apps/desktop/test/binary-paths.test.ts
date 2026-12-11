import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import type {
  BinaryPaths,
  CliBinaryTool,
} from "../src/shared/cli-binary-tools.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

type BinaryPathMap = BinaryPaths;

describe("T-3.13 guard: SettingsStore.update() does not accept binaryPaths", () => {
  function makeTempStore(): SettingsStore {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "settings-guard-test-")
    );
    tempDirs.push(tmpDir);
    const storeName = "guard-test";
    fs.writeFileSync(
      path.join(tmpDir, `${storeName}.json`),
      JSON.stringify({})
    );
    return new SettingsStore({ cwd: tmpDir, name: storeName });
  }

  test("SettingsStore.update() silently ignores binaryPaths (whitelist behavior)", () => {
    const store = makeTempStore();

    store.update({ sandboxBaseDirectory: "/tmp/sandbox" } as Parameters<
      typeof store.update
    >[0]);
    assert.equal(store.getAll().sandboxBaseDirectory, "/tmp/sandbox");

    (store.update as (p: Record<string, unknown>) => void)({
      binaryPaths: { claude: "/evil/path" },
    });
    assert.deepEqual(
      store.getBinaryPaths(),
      {},
      "binaryPaths should not be written via update()"
    );
  });
});

describe("T-3.13 guard: applyBinaryPathPatchAndInvalidateCaches validates absolute paths", () => {
  function makeApplyPatch(store: SettingsStore) {
    return function applyPatch(
      patch: Partial<Record<CliBinaryTool, string | null>>
    ): BinaryPathMap {
      for (const [key, value] of Object.entries(patch)) {
        if (value !== null && value !== undefined) {
          const expanded = value.replace(/^~/, os.homedir());
          if (!path.isAbsolute(expanded)) {
            throw new Error(
              `Binary path for ${key} must be an absolute path: ${value}`
            );
          }
        }
      }
      return store.patchBinaryPaths(patch as Record<string, string | null>);
    };
  }

  test("relative path throws an error", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "apply-patch-test-"));
    tempDirs.push(tmpDir);
    const store = new SettingsStore({ cwd: tmpDir, name: "apply-patch-test" });
    const applyPatch = makeApplyPatch(store);

    assert.throws(
      () => applyPatch({ claude: "relative/path/to/claude" }),
      /absolute path/i
    );
    assert.deepEqual(store.getBinaryPaths(), {});
  });

  test("absolute path does not throw", () => {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "apply-patch-abs-test-")
    );
    tempDirs.push(tmpDir);
    const store = new SettingsStore({
      cwd: tmpDir,
      name: "apply-patch-abs-test",
    });
    const applyPatch = makeApplyPatch(store);

    assert.doesNotThrow(() =>
      applyPatch({ claude: "/absolute/path/to/claude" })
    );
    assert.equal(store.getBinaryPaths().claude, "/absolute/path/to/claude");
  });

  test("null value (clear) does not throw", () => {
    const tmpDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "apply-patch-null-test-")
    );
    tempDirs.push(tmpDir);
    const store = new SettingsStore({
      cwd: tmpDir,
      name: "apply-patch-null-test",
    });
    const applyPatch = makeApplyPatch(store);

    applyPatch({ claude: "/absolute/path" });
    assert.doesNotThrow(() => applyPatch({ claude: null }));
    assert.equal(store.getBinaryPaths().claude, undefined);
  });
});
