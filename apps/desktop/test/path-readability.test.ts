/**
 * @file path-readability.test.ts
 * @description FEA-3639: how the fs error a path probe threw classifies into a
 * readability verdict. The verdict and the classifier live in
 * `src/main/util/path-readability.ts`, shared by the collector probes and the
 * transcript sweep.
 */
import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { classifyAccessError } from "../src/main/util/path-readability.js";

describe("classifyAccessError", () => {
  test("EACCES and EPERM (incl. macOS TCC) are blocks", () => {
    assert.equal(classifyAccessError({ code: "EACCES" }), "blocked");
    assert.equal(classifyAccessError({ code: "EPERM" }), "blocked");
  });

  test("ENOENT is absent, not a block — the harness just isn't installed", () => {
    assert.equal(classifyAccessError({ code: "ENOENT" }), "absent");
  });

  test("any other / non-error stays unknown so we never over-report a block", () => {
    assert.equal(classifyAccessError({ code: "EIO" }), "unknown");
    assert.equal(classifyAccessError(new Error("no code")), "unknown");
    assert.equal(classifyAccessError("nope"), "unknown");
    assert.equal(classifyAccessError(null), "unknown");
  });
});
