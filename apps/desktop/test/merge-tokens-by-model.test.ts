import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { mergeTokensByModel } from "../src/main/collectors/engine/merge-tokens-by-model.js";
import type { NormalizedTokenCounts } from "../src/main/collectors/types.js";
import { CODEX_FALLBACK_MODEL } from "./codex-rollout-fixture.js";

const SIBLING_MODEL = "claude-sonnet-4-5";

function counts(
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
  inferred?: true
): NormalizedTokenCounts {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    ...(inferred ? { inferred } : {}),
  };
}

describe("mergeTokensByModel (the fold's shared per-model token SSOT)", () => {
  test("sums into a model key the target already carries", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5) };

    mergeTokensByModel(target, {
      [CODEX_FALLBACK_MODEL]: counts(7, 3, 2, 1),
    });

    assert.deepEqual(target, {
      [CODEX_FALLBACK_MODEL]: counts(107, 13, 42, 6),
    });
  });

  test("adds a model key the target does not carry yet, leaving siblings alone", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5) };

    mergeTokensByModel(target, { [SIBLING_MODEL]: counts(1, 2, 3, 4) });

    assert.deepEqual(target, {
      [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5),
      [SIBLING_MODEL]: counts(1, 2, 3, 4),
    });
  });

  test("keeps `inferred` when only the target's existing entry carried it", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5, true) };

    mergeTokensByModel(target, {
      [CODEX_FALLBACK_MODEL]: counts(10, 1, 4, 0),
    });

    assert.deepEqual(
      target[CODEX_FALLBACK_MODEL],
      counts(110, 11, 44, 5, true)
    );
  });

  test("sets `inferred` when only the incoming source carries it", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5) };

    mergeTokensByModel(target, {
      [CODEX_FALLBACK_MODEL]: counts(10, 1, 4, 0, true),
    });

    assert.deepEqual(
      target[CODEX_FALLBACK_MODEL],
      counts(110, 11, 44, 5, true)
    );
  });

  test("omits `inferred` entirely when neither side carries it", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5) };

    mergeTokensByModel(target, {
      [CODEX_FALLBACK_MODEL]: counts(10, 1, 4, 0),
    });

    assert.equal(
      Object.hasOwn(target[CODEX_FALLBACK_MODEL], "inferred"),
      false
    );
  });

  test("does not mutate the source record", () => {
    const target = { [CODEX_FALLBACK_MODEL]: counts(100, 10, 40, 5) };
    const source = { [CODEX_FALLBACK_MODEL]: counts(10, 1, 4, 0, true) };

    mergeTokensByModel(target, source);

    assert.deepEqual(source, {
      [CODEX_FALLBACK_MODEL]: counts(10, 1, 4, 0, true),
    });
  });
});

describe("mergeTokensByModel: a model named __proto__ (ISS-8565)", () => {
  test("adds a __proto__ model the target does not carry yet", () => {
    const target: Record<string, NormalizedTokenCounts> = {
      [SIBLING_MODEL]: counts(100, 10, 40, 5),
    };
    const source: Record<string, NormalizedTokenCounts> = Object.create(null);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    source.__proto__ = counts(7, 3, 2, 1);

    mergeTokensByModel(target, source);

    assert.ok(Object.keys(target).includes("__proto__"));
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.deepEqual(target.__proto__, counts(7, 3, 2, 1));
    assert.deepEqual(target[SIBLING_MODEL], counts(100, 10, 40, 5));
    assert.equal(Object.getPrototypeOf(target), Object.prototype);
  });

  test("sums onto an OWN __proto__ bucket the target already carries", () => {
    const target: Record<string, NormalizedTokenCounts> = Object.create(null);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    target.__proto__ = counts(100, 10, 40, 5);
    const source: Record<string, NormalizedTokenCounts> = Object.create(null);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    source.__proto__ = counts(7, 3, 2, 1);

    mergeTokensByModel(target, source);

    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.deepEqual(target.__proto__, counts(107, 13, 42, 6));
  });

  test("defines the key on a PLAIN-LITERAL caller target", () => {
    const target: Record<string, NormalizedTokenCounts> = {};
    const source: Record<string, NormalizedTokenCounts> = Object.create(null);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    source.__proto__ = counts(7, 3, 2, 1);

    mergeTokensByModel(target, source);

    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    assert.deepEqual(target.__proto__, counts(7, 3, 2, 1));
    assert.ok(Object.hasOwn(target, "__proto__"));
  });
});
