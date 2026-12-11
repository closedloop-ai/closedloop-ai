import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  closedloopReleaseTag,
  closedloopTarballName,
  closedloopTarballUrl,
  renderClosedloopFormula,
} from "../scripts/render-closedloop-formula-lib.mjs";

const desktopDir = path.resolve(import.meta.dirname, "..");
const ENTRYPOINT = path.join(
  desktopDir,
  "scripts/render-closedloop-formula.mjs"
);
const TEMPLATE_PATH = path.join(
  desktopDir,
  "packaging/homebrew/closedloop.rb.template"
);
const VERSION = "1.2.3";
const SHA256 = "a".repeat(64);
const TEMPLATE = 'url "{{URL}}"\nversion "{{VERSION}}"\nsha256 "{{SHA256}}"\n';
const UNKNOWN_PLACEHOLDER_ERROR = /unknown placeholder/;
const INVALID_VERSION_ERROR = /Invalid closedloop version/;
const INVALID_SHA_ERROR = /Invalid sha256/;
const USAGE_ERROR = /Usage: render-closedloop-formula\.mjs/;

describe("closedloop release naming", () => {
  test("tags, names and links the tarball on the public repository", () => {
    assert.equal(closedloopReleaseTag(VERSION), "closedloop-v1.2.3");
    assert.equal(closedloopTarballName(VERSION), "closedloop-1.2.3.tar.gz");
    assert.equal(
      closedloopTarballUrl(VERSION),
      "https://github.com/closedloop-ai/closedloop-ai/releases/download/closedloop-v1.2.3/closedloop-1.2.3.tar.gz"
    );
  });
});

describe("renderClosedloopFormula", () => {
  test("fills every placeholder", () => {
    assert.equal(
      renderClosedloopFormula(TEMPLATE, { version: VERSION, sha256: SHA256 }),
      `url "${closedloopTarballUrl(VERSION)}"\nversion "1.2.3"\nsha256 "${SHA256}"\n`
    );
  });

  test("refuses a version that is not major.minor.patch", () => {
    for (const version of [
      "1.2",
      "v1.2.3",
      "1.2.3-rc.1",
      '1.2.3"; system("x',
    ]) {
      assert.throws(
        () => renderClosedloopFormula(TEMPLATE, { version, sha256: SHA256 }),
        INVALID_VERSION_ERROR
      );
    }
  });

  test("refuses a digest that is not 64 lowercase hex characters", () => {
    for (const sha256 of [
      "a".repeat(63),
      "A".repeat(64),
      `${"a".repeat(63)}g`,
    ]) {
      assert.throws(
        () => renderClosedloopFormula(TEMPLATE, { version: VERSION, sha256 }),
        INVALID_SHA_ERROR
      );
    }
  });

  test("refuses a template that still carries a placeholder it does not know", () => {
    assert.throws(
      () =>
        renderClosedloopFormula(`${TEMPLATE}{{UNKNOWN}}\n`, {
          version: VERSION,
          sha256: SHA256,
        }),
      UNKNOWN_PLACEHOLDER_ERROR
    );
  });
});

describe("render-closedloop-formula.mjs", () => {
  let outputDir: string | undefined;

  afterEach(() => {
    if (outputDir) {
      rmSync(outputDir, { recursive: true, force: true });
      outputDir = undefined;
    }
  });

  test("writes the rendered checked-in template to the output path", () => {
    outputDir = mkdtempSync(path.join(tmpdir(), "closedloop-formula-"));
    const output = path.join(outputDir, "closedloop.rb");
    const result = spawnSync(
      process.execPath,
      [ENTRYPOINT, VERSION, SHA256, output],
      { encoding: "utf8" }
    );
    if (result.error) {
      throw result.error;
    }
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(output, "utf8"),
      renderClosedloopFormula(readFileSync(TEMPLATE_PATH, "utf8"), {
        version: VERSION,
        sha256: SHA256,
      })
    );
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
