import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import {
  openDaemonLogFile,
  resolveDaemonLogPath,
} from "../src/daemon/daemon-log-file.js";

const FIRST_LINE = /first line/;
const SECOND_LINE = /second/;

const dirs: string[] = [];

function dataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "cldl-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("daemon log file (ISS-13457)", () => {
  test("is owner-only and rolls over at the cap, keeping one previous file", () => {
    const dir = dataDir();
    const log = openDaemonLogFile(dir, { maxBytes: 64 });
    log.sink(
      "info",
      "first line that is long enough to fill the whole cap on its own"
    );
    log.sink("info", "second");
    log.close();

    const logPath = resolveDaemonLogPath(dir);
    assert.equal(statSync(logPath).mode.toString(8).slice(-3), "600");
    assert.match(readFileSync(`${logPath}.1`, "utf8"), FIRST_LINE);
    const current = readFileSync(logPath, "utf8");
    assert.match(current, SECOND_LINE);
    assert.doesNotMatch(current, FIRST_LINE);
  });
});
