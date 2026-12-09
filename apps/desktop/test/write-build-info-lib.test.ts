import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  BuildInfoWriteOutcome,
  renderBuildInfoSource,
  resolveAppVersion,
  writeBuildInfoIfChanged,
} from "../scripts/write-build-info-lib.mjs";

const DESKTOP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENTRYPOINT = join(DESKTOP_DIR, "scripts", "write-build-info.mjs");
const GENERATED_FILE = join(DESKTOP_DIR, "src", "shared", "build-info.ts");
const DISPLAY_PATH = "src/shared/build-info.ts";
const UNCHANGED_MESSAGE = "write-build-info: unchanged\n";
const WROTE_MESSAGE = `write-build-info: wrote ${DISPLAY_PATH}\n`;

const SPAWN_TIMEOUT_MS = 30_000;
const CASE_TIMEOUT_MS = 120_000;

function runToCompletion(
  command: string,
  args: readonly string[],
  label: string
): string {
  const result = spawnSync(command, [...args], {
    cwd: DESKTOP_DIR,
    encoding: "utf8",
    killSignal: "SIGKILL",
    timeout: SPAWN_TIMEOUT_MS,
  });

  if (result.error) {
    throw new Error(
      `${label} did not exit on its own: ${result.error.message}`
    );
  }
  if (result.status !== 0) {
    throw new Error(
      `${label} exited ${result.status}\n${result.stdout}\n${result.stderr}`
    );
  }
  return result.stdout;
}

const PINNED_MTIME_SECONDS = 1_600_000_000;

function withTempDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "write-build-info-lib-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("ISS-5303: build-info source render", () => {
  test("emits the generated header and both build constants", () => {
    assert.equal(
      renderBuildInfoSource({
        commitHash: "34dfd645e5b5005755deb1f302d511bf70a818a1",
        appVersion: "0.16.69",
      }),
      `// AUTO-GENERATED — do not edit
export const BUILD_COMMIT_HASH = "34dfd645e5b5005755deb1f302d511bf70a818a1";
export const BUILD_APP_VERSION = "0.16.69";
`
    );
  });

  test("takes a string version straight from the parsed package.json", () => {
    assert.equal(resolveAppVersion({ version: "0.16.69" }), "0.16.69");
  });

  test("degrades a missing or non-string version to an empty string", () => {
    assert.equal(resolveAppVersion({}), "");
    assert.equal(resolveAppVersion({ version: 16 }), "");
    assert.equal(resolveAppVersion(null), "");
    assert.equal(resolveAppVersion("0.16.69"), "");
  });
});

describe("ISS-5303: build-info is written only when its bytes change", () => {
  test("writes when the output file does not exist yet", () => {
    withTempDir((dir) => {
      const outFile = join(dir, "build-info.ts");
      const contents = renderBuildInfoSource({
        commitHash: "aaaa1111",
        appVersion: "1.0.0",
      });

      const result = writeBuildInfoIfChanged({
        outFile,
        contents,
        displayPath: DISPLAY_PATH,
      });

      assert.equal(result.outcome, BuildInfoWriteOutcome.Wrote);
      assert.equal(result.message, WROTE_MESSAGE);
      assert.equal(readFileSync(outFile, "utf8"), contents);
    });
  });

  test("overwrites when the existing file differs", () => {
    withTempDir((dir) => {
      const outFile = join(dir, "build-info.ts");
      writeFileSync(
        outFile,
        renderBuildInfoSource({
          commitHash: "stale000",
          appVersion: "0.9.0",
        }),
        "utf8"
      );
      const contents = renderBuildInfoSource({
        commitHash: "fresh111",
        appVersion: "1.0.0",
      });

      const result = writeBuildInfoIfChanged({
        outFile,
        contents,
        displayPath: DISPLAY_PATH,
      });

      assert.equal(result.outcome, BuildInfoWriteOutcome.Wrote);
      assert.equal(result.message, WROTE_MESSAGE);
      assert.equal(readFileSync(outFile, "utf8"), contents);
    });
  });

  test("leaves the file completely untouched when the bytes match", () => {
    withTempDir((dir) => {
      const outFile = join(dir, "build-info.ts");
      const contents = renderBuildInfoSource({
        commitHash: "aaaa1111",
        appVersion: "1.0.0",
      });
      writeFileSync(outFile, contents, "utf8");
      utimesSync(outFile, PINNED_MTIME_SECONDS, PINNED_MTIME_SECONDS);
      const mtimeBefore = statSync(outFile).mtimeMs;

      const result = writeBuildInfoIfChanged({
        outFile,
        contents,
        displayPath: DISPLAY_PATH,
      });

      assert.equal(result.outcome, BuildInfoWriteOutcome.Unchanged);
      assert.equal(result.message, UNCHANGED_MESSAGE);
      assert.equal(
        statSync(outFile).mtimeMs,
        mtimeBefore,
        "an unchanged run must not touch the file's mtime"
      );
    });
  });

  test("a single differing byte is enough to trigger the write", () => {
    withTempDir((dir) => {
      const outFile = join(dir, "build-info.ts");
      const contents = renderBuildInfoSource({
        commitHash: "aaaa1111",
        appVersion: "1.0.0",
      });
      writeFileSync(outFile, `${contents} `, "utf8");

      const result = writeBuildInfoIfChanged({
        outFile,
        contents,
        displayPath: DISPLAY_PATH,
      });

      assert.equal(result.outcome, BuildInfoWriteOutcome.Wrote);
      assert.equal(readFileSync(outFile, "utf8"), contents);
    });
  });
});

describe("ISS-5303: write-build-info.mjs is wired to the lib", () => {
  test("the entrypoint renders through the lib and reports 'unchanged' on a repeat run", {
    timeout: CASE_TIMEOUT_MS,
  }, () => {
    runToCompletion(process.execPath, [ENTRYPOINT], "write-build-info");
    const second = runToCompletion(
      process.execPath,
      [ENTRYPOINT],
      "write-build-info"
    );

    assert.equal(second, UNCHANGED_MESSAGE);

    const commitHash = runToCompletion(
      "git",
      ["rev-parse", "HEAD"],
      "git rev-parse"
    ).trim();
    const appVersion = resolveAppVersion(
      JSON.parse(readFileSync(join(DESKTOP_DIR, "package.json"), "utf8"))
    );

    assert.equal(
      readFileSync(GENERATED_FILE, "utf8"),
      renderBuildInfoSource({ commitHash, appVersion })
    );
  });
});
