import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "vitest";
import { linkExclusive } from "../src/main/util/fs-link-exclusive.js";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "link-exclusive-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("linkExclusive (ISS-14073)", () => {
  test("creates the target from the staged file when nothing is there", () => {
    const staged = path.join(dir, "staged");
    const target = path.join(dir, "target");
    writeFileSync(staged, "mine");
    assert.equal(linkExclusive(staged, target), true);
    assert.equal(readFileSync(target, "utf8"), "mine");
  });

  test("leaves a target another writer created and reports it lost", () => {
    const staged = path.join(dir, "staged");
    const target = path.join(dir, "target");
    writeFileSync(staged, "mine");
    writeFileSync(target, "theirs");
    assert.equal(linkExclusive(staged, target), false);
    assert.equal(readFileSync(target, "utf8"), "theirs");
  });

  test("rethrows any other failure", () => {
    assert.throws(
      () => linkExclusive(path.join(dir, "missing"), path.join(dir, "target")),
      (error: unknown) =>
        error instanceof Error && "code" in error && error.code === "ENOENT"
    );
  });
});
