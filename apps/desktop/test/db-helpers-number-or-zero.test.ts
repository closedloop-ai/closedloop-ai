import assert from "node:assert/strict";
import { test } from "vitest";
import {
  nullableNumber,
  numberOrZero,
} from "../src/main/database/db-helpers.js";

test("numberOrZero maps null and undefined to 0", () => {
  assert.equal(numberOrZero(null), 0);
  assert.equal(numberOrZero(undefined), 0);
});

test("numberOrZero converts bigint aggregates to a JS number", () => {
  for (const [input, expected] of [
    [0n, 0],
    [42n, 42],
    [-7n, -7],
    [BigInt(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ] as const) {
    assert.equal(numberOrZero(input), expected);
  }
});

test("numberOrZero passes finite numbers through unchanged", () => {
  for (const input of [0, -0, 1, -3.5, Number.MAX_SAFE_INTEGER]) {
    assert.ok(
      Object.is(numberOrZero(input), input),
      `expected ${String(input)} to pass through verbatim`
    );
  }
});

test("numberOrZero maps non-finite numbers to 0", () => {
  for (const input of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ]) {
    assert.ok(
      Object.is(numberOrZero(input), 0),
      `expected ${String(input)} to degrade to 0`
    );
  }
});

test("numberOrZero converts numeric strings to a number", () => {
  for (const [input, expected] of [
    ["0", 0],
    ["42", 42],
    ["-3.5", -3.5],
    ["", 0],
  ] as const) {
    assert.equal(numberOrZero(input), expected);
  }
});

test("numberOrZero maps a non-numeric string to 0", () => {
  for (const input of ["n/a", "abc", "12abc", "NaN", "1.2.3", "--3", "1e999"]) {
    assert.ok(
      Object.is(numberOrZero(input), 0),
      `expected ${input} to degrade to 0`
    );
  }
});

test("nullableNumber degrades to null over the same input union", () => {
  assert.equal(nullableNumber(null), null);
  assert.equal(nullableNumber(undefined), null);
  for (const input of [
    "n/a",
    "abc",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ]) {
    assert.equal(
      nullableNumber(input),
      null,
      `expected ${String(input)} to degrade to null, not 0`
    );
  }
  for (const [input, expected] of [
    [0, 0],
    [-3.5, -3.5],
    [42n, 42],
    ["-3.5", -3.5],
    ["", 0],
  ] as const) {
    assert.equal(nullableNumber(input), expected);
    assert.equal(numberOrZero(input), expected);
  }
});
