import assert from "node:assert/strict";
import { describe, it, test } from "vitest";
import {
  buildUsage as buildUsageTwin,
  computeTokenCost as computeTokenCostTwin,
  estimateTokenCost,
  type TokenCostInput,
  TokenCostNotPricedReason,
} from "../src/shared/token-cost.js";

const VALID_INPUT_FIXTURE: Array<{
  name: string;
  input: TokenCostInput;
  expectedProvider: string;
  expectedCostUsd: number;
}> = [
  {
    name: "anthropic fresh input only",
    input: {
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    expectedProvider: "anthropic",
    expectedCostUsd: 0.005,
  },
  {
    name: "anthropic cache, no output (additive grand total)",
    input: {
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 0,
      cacheReadTokens: 500,
      cacheWriteTokens: 300,
    },
    expectedProvider: "anthropic",
    expectedCostUsd: 0.007_125,
  },
  {
    name: "anthropic with cache + output (additive grand total)",
    input: {
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 500,
      cacheWriteTokens: 300,
    },
    expectedProvider: "anthropic",
    expectedCostUsd: 0.012_125,
  },
  {
    name: "openai fresh input, no cache",
    input: {
      model: "gpt-4.1",
      inputTokens: 1000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.002,
  },
  {
    name: "openai fresh input with cache + output (always additive)",
    input: {
      model: "gpt-4.1",
      inputTokens: 1025,
      outputTokens: 510,
      cacheReadTokens: 255,
      cacheWriteTokens: 100,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.006_457_5,
  },
  {
    name: "gpt-5.4 input + output + cache subset",
    input: {
      model: "gpt-5.4",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      cacheWriteTokens: 0,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.010_05,
  },
  {
    name: "gpt-5-codex input + output + cache subset",
    input: {
      model: "gpt-5-codex",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      cacheWriteTokens: 0,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.006_275,
  },
  {
    name: "gpt-5.4-mini input + output + cache subset",
    input: {
      model: "gpt-5.4-mini",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      cacheWriteTokens: 0,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.003_015,
  },
  {
    name: "gpt-5.5 input + output + cache subset",
    input: {
      model: "gpt-5.5",
      inputTokens: 1000,
      outputTokens: 500,
      cacheReadTokens: 200,
      cacheWriteTokens: 0,
    },
    expectedProvider: "openai",
    expectedCostUsd: 0.0201,
  },
  {
    name: "all zero tokens",
    input: {
      model: "claude-opus-4-5",
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    expectedProvider: "anthropic",
    expectedCostUsd: 0,
  },
  {
    name: "timestamped historical pricing",
    input: {
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      timestamp: new Date("2026-01-15T00:00:00.000Z"),
    },
    expectedProvider: "anthropic",
    expectedCostUsd: 0.0075,
  },
];

const INVALID_INPUT_FIXTURE: Array<{
  name: string;
  input: TokenCostInput;
  expectedReason: TokenCostNotPricedReason;
}> = [
  {
    name: "unknown model (no_match)",
    input: {
      model: "totally-made-up-model-xyz",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 25,
      cacheWriteTokens: 10,
    },
    expectedReason: "no_match",
  },
  {
    name: "empty model (unknown_model)",
    input: {
      model: "",
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    expectedReason: "unknown_model",
  },
];

describe("valid inputs price to the expected costUsd with priced=true", () => {
  for (const {
    name,
    input,
    expectedProvider,
    expectedCostUsd,
  } of VALID_INPUT_FIXTURE) {
    it(name, () => {
      const result = computeTokenCostTwin(input);
      assert.equal(result.priced, true, "priced flag");
      assert.equal(result.provider, expectedProvider, "provider");
      assert.equal(typeof result.costUsd, "number", "costUsd type");
      assert.equal(result.costUsd, expectedCostUsd, "costUsd value");
    });
  }
});

describe("invalid inputs refuse cleanly: priced=false, null cost, typed reason", () => {
  for (const { name, input, expectedReason } of INVALID_INPUT_FIXTURE) {
    it(name, () => {
      const result = computeTokenCostTwin(input);
      assert.equal(result.priced, false, "priced flag");
      assert.equal(result.costUsd, null, "costUsd null");
      assert.ok(
        typeof result.reason === "string" && result.reason.length > 0,
        "reason non-empty string"
      );
      assert.equal(result.reason, expectedReason, "reason value");
    });
  }
});

test("unpriced models surface a typed reason, never a wrong number", () => {
  const unknown = computeTokenCostTwin({
    model: "totally-made-up-model-xyz",
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  assert.deepEqual(unknown, {
    priced: false,
    provider: null,
    costUsd: null,
    inputCostUsd: null,
    outputCostUsd: null,
    cacheReadCostUsd: null,
    cacheWriteCostUsd: null,
    reason: TokenCostNotPricedReason.NoMatch,
  });

  const empty = computeTokenCostTwin({
    model: "",
    inputTokens: 100,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  assert.equal(empty.priced, false);
  assert.equal(empty.reason, TokenCostNotPricedReason.UnknownModel);
});

test("FEA-2085: gpt-5-codex prices; the bare gpt-codex placeholder does not", () => {
  const codex = computeTokenCostTwin({
    model: "gpt-5-codex",
    inputTokens: 1000,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });
  assert.equal(codex.priced, true, "gpt-5-codex must price");
  assert.equal(codex.provider, "openai");
  assert.ok((codex.costUsd ?? 0) > 0, "gpt-5-codex cost must be > 0");

  const placeholder = computeTokenCostTwin({
    model: "gpt-codex",
    inputTokens: 1000,
    outputTokens: 50,
    cacheReadTokens: 25,
    cacheWriteTokens: 10,
  });
  assert.equal(placeholder.priced, false, "bare gpt-codex must not price");
  assert.equal(placeholder.reason, "no_match");
});

test("buildUsage always sums to the genai-prices grand total (no per-provider branch)", () => {
  const counts = { input: 1000, output: 0, cacheRead: 500, cacheWrite: 300 };
  assert.equal(
    (buildUsageTwin(counts) as { input_tokens: number }).input_tokens,
    1800
  );
});

test("a Codex-shaped fresh row with cacheRead > input prices without compute_error (FEA-2082 regression)", () => {
  const result = computeTokenCostTwin({
    model: "gpt-5.5",
    inputTokens: 149_588,
    outputTokens: 1000,
    cacheReadTokens: 406_144,
    cacheWriteTokens: 0,
  });
  assert.equal(result.priced, true, "priced");
  assert.equal(result.reason, null, "no not-priced reason");
  assert.ok((result.costUsd ?? 0) > 0, "positive costUsd");
});

test("refuses corrupt token counts (negative / non-finite) with invalid_count, not a lying $0", () => {
  const valid = {
    model: "claude-opus-4-5",
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (const bad of [
    { ...valid, inputTokens: -50 },
    { ...valid, outputTokens: Number.NaN },
    { ...valid, cacheReadTokens: Number.POSITIVE_INFINITY },
  ]) {
    const result = computeTokenCostTwin(bad);
    assert.equal(result.priced, false, "not priced");
    assert.equal(
      result.reason,
      TokenCostNotPricedReason.InvalidCount,
      "invalid_count reason"
    );
    assert.equal(result.costUsd, null, "null cost (unknown, not $0)");
  }
});

const LEGACY_COST_FIXTURES: Array<{
  name: string;
  model: string;
}> = [
  { name: "anthropic flagship (claude-opus-4-8)", model: "claude-opus-4-8" },
  { name: "openai flagship (gpt-5.5)", model: "gpt-5.5" },
];

test("estimateTokenCost prices a non-zero costUsd for current flagship models", () => {
  for (const { name, model } of LEGACY_COST_FIXTURES) {
    const estimate = estimateTokenCost({
      model,
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 500,
      cacheWriteTokens: 300,
    });
    assert.ok(estimate !== undefined, `priced (defined) for: ${name}`);
    assert.equal(typeof estimate.costUsd, "number", `costUsd number: ${name}`);
    assert.ok(estimate.costUsd > 0, `costUsd strictly positive for: ${name}`);
    assert.equal(
      estimate.inputCostUsd,
      0.005,
      `inputCostUsd pinned for: ${name}`
    );
    const expectedCacheWrite = model.startsWith("claude-") ? 0.001_875 : 0.0015;
    assert.ok(
      Math.abs(estimate.cacheWriteCostUsd - expectedCacheWrite) < 1e-12,
      `cacheWriteCostUsd pinned for: ${name}: ${estimate.cacheWriteCostUsd} vs ${expectedCacheWrite}`
    );
    assert.ok(
      Math.abs(estimate.cacheReadCostUsd - 0.000_25) < 1e-12,
      `cacheReadCostUsd pinned for: ${name}: ${estimate.cacheReadCostUsd} vs 0.00025`
    );
    const componentSum =
      estimate.inputCostUsd +
      estimate.outputCostUsd +
      estimate.cacheReadCostUsd +
      estimate.cacheWriteCostUsd;
    assert.ok(
      Math.abs(componentSum - estimate.costUsd) < 1e-12,
      `components sum to costUsd for: ${name}`
    );
  }
});

test("FEA-3546: estimateTokenCost prices an unknown Codex model at the Opus-standard fallback (never $0)", () => {
  const pure = computeTokenCostTwin({
    model: "gpt-5.9-zzz-unknown",
    inputTokens: 346_789,
    outputTokens: 12_366,
    cacheReadTokens: 2_560_256,
    cacheWriteTokens: 0,
  });
  assert.equal(
    pure.priced,
    false,
    "pure engine still refuses the unknown model"
  );
  assert.equal(pure.reason, TokenCostNotPricedReason.NoMatch);

  const estimate = estimateTokenCost({
    model: "gpt-5.9-zzz-unknown",
    inputTokens: 346_789,
    outputTokens: 12_366,
    cacheReadTokens: 2_560_256,
    cacheWriteTokens: 0,
  });
  assert.ok(estimate !== undefined, "estimate is priced via the fallback");
  const expected =
    (346_789 / 1e6) * 5 + (12_366 / 1e6) * 25 + (2_560_256 / 1e6) * 0.5;
  assert.ok(
    Math.abs(estimate.costUsd - expected) < 1e-9,
    `fallback costUsd ${estimate.costUsd} ≈ ${expected}`
  );
  assert.ok(
    estimate.costUsd > 1,
    "heavy usage yields a real, non-trivial cost"
  );
});

const NULLABLE_ROW_MODEL = "claude-opus-4-5";

test("estimateTokenCost coerces absent counts to zero rather than refusing the row", () => {
  const estimate = estimateTokenCost({
    model: NULLABLE_ROW_MODEL,
    inputTokens: null,
    outputTokens: undefined,
    cacheReadTokens: null,
    cacheWriteTokens: undefined,
  });
  assert.ok(estimate !== undefined, "a countless row is still priceable");
  assert.deepEqual(estimate, {
    costUsd: 0,
    inputCostUsd: 0,
    outputCostUsd: 0,
    cacheReadCostUsd: 0,
    cacheWriteCostUsd: 0,
    cacheWriteTtlPremiumUsd: 0,
    unknownModelFallbackApplied: false,
  });
});

test("estimateTokenCost returns undefined for a row with no model, never a fabricated $0", () => {
  for (const model of [null, undefined, ""]) {
    assert.equal(
      estimateTokenCost({
        model,
        inputTokens: 346_789,
        outputTokens: 12_366,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
      undefined,
      `no model (${JSON.stringify(model)}) must not be priced`
    );
  }
  assert.ok(
    estimateTokenCost({
      model: "gpt-5.9-zzz-unknown",
      inputTokens: 346_789,
      outputTokens: 12_366,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }) !== undefined,
    "an unknown-but-present model id still prices via the FEA-3546 fallback"
  );
});

const OBSERVED_AT_ROW = {
  model: NULLABLE_ROW_MODEL,
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

test("estimateTokenCost degrades an unusable observedAt to unstamped pricing", () => {
  const unstamped = estimateTokenCost(OBSERVED_AT_ROW);
  assert.ok(unstamped !== undefined, "baseline row prices");
  for (const observedAt of [
    new Date("nope"),
    "not-a-date",
    "",
    null,
    undefined,
  ]) {
    const estimate = estimateTokenCost({ ...OBSERVED_AT_ROW, observedAt });
    assert.ok(
      estimate !== undefined,
      `an unusable observedAt (${String(observedAt)}) must not un-price the row`
    );
    assert.deepEqual(
      estimate,
      unstamped,
      `an unusable observedAt (${String(observedAt)}) must price identically to omitting it`
    );
  }
});

test("estimateTokenCost accepts observedAt as an ISO string exactly as it accepts a Date", () => {
  const iso = "2026-01-15T00:00:00.000Z";
  const fromString = estimateTokenCost({ ...OBSERVED_AT_ROW, observedAt: iso });
  assert.ok(fromString !== undefined, "an ISO-string observedAt prices");
  assert.deepEqual(
    fromString,
    estimateTokenCost({ ...OBSERVED_AT_ROW, observedAt: new Date(iso) })
  );
});
