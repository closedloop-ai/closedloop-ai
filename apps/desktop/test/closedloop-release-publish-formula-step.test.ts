/**
 * ISS-14311: executes `closedloop-release-publish.yml`'s "Bump the tap formula"
 * `run:` body with a scripted `gh`, through the ISS-14305 cask harness.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "vitest";
import { parse } from "yaml";

import { runCaskStep } from "./desktop-release-cask-harness";

const WORKFLOW_PATH = path.resolve(
  import.meta.dirname,
  "../../../.github/workflows/closedloop-release-publish.yml"
);
const BUMP_FORMULA_STEP_NAME = "Bump the tap formula";
const FORMULA_PAYLOAD_PATH = "release/closedloop.rb";
const FORMULA = 'class Closedloop < Formula\n  version "1.2.3"\nend\n';
const FORMULA_TAP_CONTENTS_PATH =
  "repos/closedloop-ai/homebrew-tap/contents/Formula/closedloop.rb";
const TAP_FILE_SHA = "c".repeat(40);
const SERVER_ERROR = {
  body: '{"message":"Server Error","status":"500"}',
  stderr: "gh: Server Error (HTTP 500)",
};

const workflow = parse(fs.readFileSync(WORKFLOW_PATH, "utf8")) as {
  jobs?: Record<string, { steps?: { name?: string; run?: string }[] }>;
};
const bumpRun =
  workflow.jobs?.publish?.steps?.find(
    (step) => step.name === BUMP_FORMULA_STEP_NAME
  )?.run ?? "";

const shaArgs = (putArgs: string[]) =>
  putArgs.filter((arg) => arg.startsWith("sha="));

describe("Homebrew formula bump (ISS-14311)", () => {
  test("a 200 read updates the formula in place with the tap's sha", () => {
    const result = runCaskStep(bumpRun, {
      files: { [FORMULA_PAYLOAD_PATH]: FORMULA },
      tapSha: TAP_FILE_SHA,
    });

    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.putArgs.includes(FORMULA_TAP_CONTENTS_PATH));
    assert.deepEqual(shaArgs(result.putArgs), [`sha=${TAP_FILE_SHA}`]);
  });

  test("a 404 read creates the formula: the PUT sends no sha", () => {
    const result = runCaskStep(bumpRun, {
      files: { [FORMULA_PAYLOAD_PATH]: FORMULA },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      result.putArgs.includes(
        `content=${Buffer.from(FORMULA).toString("base64")}`
      )
    );
    assert.deepEqual(shaArgs(result.putArgs), []);
  });

  test("any other failed read fails the bump and writes nothing", () => {
    const result = runCaskStep(bumpRun, {
      files: { [FORMULA_PAYLOAD_PATH]: FORMULA },
      tapReadFailure: SERVER_ERROR,
    });

    assert.notEqual(result.status, 0);
    assert.deepEqual(result.putArgs, []);
    assert.ok(result.stderr.includes(SERVER_ERROR.stderr), result.stderr);
  });
});
