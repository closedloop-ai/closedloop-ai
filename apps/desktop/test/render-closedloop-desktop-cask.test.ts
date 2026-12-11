import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { renderClosedloopDesktopCask } from "../scripts/render-closedloop-formula-lib.mjs";

const desktopDir = path.resolve(import.meta.dirname, "..");
const ENTRYPOINT = path.join(
  desktopDir,
  "scripts/render-closedloop-desktop-cask.mjs"
);
const TEMPLATE_PATH = path.join(
  desktopDir,
  "packaging/homebrew/closedloop-desktop.rb.template"
);
const VERSION = "0.17.893";
const SHA256 = "b".repeat(64);
const TEMPLATE =
  'version "{{VERSION}}"\nsha256 "{{SHA256}}"\nurl "https://example.test/desktop-v#{version}.dmg"\n';
const UNKNOWN_PLACEHOLDER_ERROR = /cask template has an unknown placeholder/;
const INVALID_VERSION_ERROR = /Invalid closedloop version/;
const INVALID_SHA_ERROR = /Invalid sha256/;
const USAGE_ERROR = /Usage: render-closedloop-desktop-cask\.mjs/;

describe("renderClosedloopDesktopCask", () => {
  test("fills the version and digest and leaves the Ruby interpolation alone", () => {
    assert.equal(
      renderClosedloopDesktopCask(TEMPLATE, {
        version: VERSION,
        sha256: SHA256,
      }),
      `version "0.17.893"\nsha256 "${SHA256}"\nurl "https://example.test/desktop-v#{version}.dmg"\n`
    );
  });

  test("refuses a version that is not major.minor.patch", () => {
    for (const version of [
      "0.17",
      "v0.17.893",
      "0.17.893-rc.1",
      '0.17.893"; system("x',
    ]) {
      assert.throws(
        () =>
          renderClosedloopDesktopCask(TEMPLATE, { version, sha256: SHA256 }),
        INVALID_VERSION_ERROR
      );
    }
  });

  test("refuses a digest that is not 64 lowercase hex characters", () => {
    for (const sha256 of [
      "b".repeat(63),
      "B".repeat(64),
      `${"b".repeat(63)}g`,
    ]) {
      assert.throws(
        () =>
          renderClosedloopDesktopCask(TEMPLATE, { version: VERSION, sha256 }),
        INVALID_SHA_ERROR
      );
    }
  });

  test("refuses a template that still carries a placeholder it does not know", () => {
    for (const placeholder of ["{{UNKNOWN}}", "{{URL}}"]) {
      assert.throws(
        () =>
          renderClosedloopDesktopCask(`${TEMPLATE}${placeholder}\n`, {
            version: VERSION,
            sha256: SHA256,
          }),
        UNKNOWN_PLACEHOLDER_ERROR
      );
    }
  });
});

describe("render-closedloop-desktop-cask.mjs", () => {
  let outputDir: string | undefined;

  afterEach(() => {
    if (outputDir) {
      rmSync(outputDir, { recursive: true, force: true });
      outputDir = undefined;
    }
  });

  test("writes the rendered checked-in template to the output path", () => {
    outputDir = mkdtempSync(path.join(tmpdir(), "closedloop-desktop-cask-"));
    const output = path.join(outputDir, "closedloop-desktop.rb");
    const result = spawnSync(
      process.execPath,
      [ENTRYPOINT, VERSION, SHA256, output],
      { encoding: "utf8" }
    );
    if (result.error) {
      throw result.error;
    }
    assert.equal(result.status, 0, result.stderr);
    const rendered = readFileSync(output, "utf8");
    assert.equal(
      rendered,
      renderClosedloopDesktopCask(readFileSync(TEMPLATE_PATH, "utf8"), {
        version: VERSION,
        sha256: SHA256,
      })
    );
    assert.ok(rendered.includes(`version "${VERSION}"`));
    assert.ok(rendered.includes(`sha256 "${SHA256}"`));
  });

  test("exits non-zero with its usage when an argument is missing", () => {
    const result = spawnSync(process.execPath, [ENTRYPOINT, VERSION, SHA256], {
      encoding: "utf8",
    });
    if (result.error) {
      throw result.error;
    }
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, USAGE_ERROR);
  });
});
