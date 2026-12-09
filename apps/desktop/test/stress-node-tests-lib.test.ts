import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { censusTestFiles } from "../scripts/node-test-census.mjs";
import {
  positiveIntEnv,
  StressLane,
  stressLane,
} from "../scripts/stress-node-tests-lib.mjs";
import {
  calledIdentifiers,
  declaredFunctionNames,
  namedImportsFrom,
  parseDesktopScript,
} from "./helpers/entrypoint-wiring.js";

const FALLBACK = 50;

describe("ISS-5303: positiveIntEnv bounds the stress-run knobs", () => {
  test("takes a valid positive integer", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, {
        STRESS_ITERS: "7",
      }),
      7
    );
  });

  test("falls back when the variable is unset", () => {
    assert.equal(positiveIntEnv("STRESS_ITERS", FALLBACK, {}), FALLBACK);
  });

  test("falls back on zero", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "0" }),
      FALLBACK
    );
  });

  test("falls back on a negative value", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "-3" }),
      FALLBACK
    );
  });

  test("falls back on a non-numeric value", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "lots" }),
      FALLBACK
    );
  });

  test("falls back on an empty string", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "" }),
      FALLBACK
    );
  });

  test("truncates a float rather than rejecting it", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "2.9" }),
      2
    );
  });

  test("falls back on a fraction below one, which truncates to zero", () => {
    assert.equal(
      positiveIntEnv("STRESS_ITERS", FALLBACK, { STRESS_ITERS: "0.9" }),
      FALLBACK
    );
  });

  test("reads the named variable, not some other one", () => {
    assert.equal(
      positiveIntEnv("STRESS_TIMEOUT_MS", FALLBACK, {
        STRESS_ITERS: "9",
        STRESS_TIMEOUT_MS: "240000",
      }),
      240_000
    );
  });
});

describe("ISS-4934: stressLane takes the lane from the census", () => {
  test("puts a Vitest-lane file on Vitest, not tsx --test", () => {
    const census = censusTestFiles();
    assert.ok(census.vitest.length > 0, "census has no Vitest-lane files");

    assert.equal(stressLane(census.vitest[0], census), StressLane.Vitest);
  });

  test("keeps a legacy-lane file on node:test", () => {
    const census = censusTestFiles();
    assert.ok(census.nodeTest.length > 0, "census has no legacy-lane files");

    assert.equal(stressLane(census.nodeTest[0], census), StressLane.NodeTest);
  });

  test("a file the census does not cover keeps the legacy behaviour", () => {
    assert.equal(
      stressLane("test/ingest-orchestrater.test.ts", { vitest: [] }),
      StressLane.NodeTest
    );
  });
});

describe("ISS-5303: stress-node-tests.mjs is wired to the lib", () => {
  test("imports the helper and does not redeclare it", () => {
    const entrypoint = parseDesktopScript("stress-node-tests.mjs");

    assert.deepEqual(
      namedImportsFrom(entrypoint, "./stress-node-tests-lib.mjs"),
      ["StressLane", "positiveIntEnv", "stressFiles", "stressLane"]
    );
    assert.equal(
      declaredFunctionNames(entrypoint).includes("positiveIntEnv"),
      false
    );
  });

  test("still derives all three knobs through it", () => {
    const called = calledIdentifiers(
      parseDesktopScript("stress-node-tests.mjs")
    );

    assert.equal(called.filter((name) => name === "positiveIntEnv").length, 3);
  });

  test("ISS-4934: derives the runner through the lane selector", () => {
    const entrypoint = parseDesktopScript("stress-node-tests.mjs");

    assert.deepEqual(namedImportsFrom(entrypoint, "./node-test-census.mjs"), [
      "censusTestFiles",
    ]);
    assert.equal(
      calledIdentifiers(entrypoint).filter((name) => name === "stressLane")
        .length,
      1
    );
  });
});
