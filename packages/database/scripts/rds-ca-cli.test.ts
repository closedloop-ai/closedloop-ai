import { expect, test } from "vitest";
import {
  readStatusJsonPath,
  shouldCheck,
  shouldRunMain,
  statusExitCode,
} from "./rds-ca-cli";
import { RdsCaBundleStatus } from "./rds-ca-status.js";

const NODE = "/usr/bin/node";
const SCRIPT = "/repo/packages/database/scripts/generate-rds-ca-bundle.ts";

test("RDS CA exit code distinguishes drift from a failed check", () => {
  expect(statusExitCode(RdsCaBundleStatus.Match)).toBe(0);
  expect(statusExitCode(RdsCaBundleStatus.Drift)).toBe(2);
  expect(statusExitCode(RdsCaBundleStatus.FetchFailed)).toBe(1);
  expect(statusExitCode(RdsCaBundleStatus.InvalidBundle)).toBe(1);
  expect(statusExitCode(RdsCaBundleStatus.UnexpectedFailure)).toBe(1);
});

test("RDS CA exit code never collapses drift into success", () => {
  expect(statusExitCode(RdsCaBundleStatus.Drift)).not.toBe(0);
});

test("RDS CA status-json path is read from the argument after the flag", () => {
  expect(
    readStatusJsonPath([NODE, SCRIPT, "--status-json", "out/status.json"])
  ).toBe("out/status.json");
});

test("RDS CA status-json path is undefined when the flag is absent", () => {
  expect(readStatusJsonPath([NODE, SCRIPT])).toBeUndefined();
  expect(readStatusJsonPath([NODE, SCRIPT, "--check"])).toBeUndefined();
});

test("RDS CA status-json REFUSES the flag without a path", () => {
  expect(() => readStatusJsonPath([NODE, SCRIPT, "--status-json"])).toThrow(
    "--status-json requires an output path"
  );
});

test("RDS CA status-json refuses an empty path argument", () => {
  expect(() => readStatusJsonPath([NODE, SCRIPT, "--status-json", ""])).toThrow(
    "--status-json requires an output path"
  );
});

test("RDS CA check flag is detected anywhere in argv", () => {
  expect(shouldCheck([NODE, SCRIPT, "--check"])).toBe(true);
  expect(shouldCheck([NODE, SCRIPT, "--status-json", "x", "--check"])).toBe(
    true
  );
  expect(shouldCheck([NODE, SCRIPT])).toBe(false);
});

test("RDS CA main runs only when the script is the entry point", () => {
  expect(shouldRunMain([NODE, SCRIPT])).toBe(true);
  expect(shouldRunMain([NODE, "/repo/node_modules/.bin/vitest"])).toBe(false);
});

test("RDS CA main entry check tolerates a missing argv slot", () => {
  expect(shouldRunMain([NODE])).toBe(false);
  expect(shouldRunMain([])).toBe(false);
});
