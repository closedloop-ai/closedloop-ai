import assert from "node:assert/strict";
import { test } from "vitest";

import {
  type BillingModeDetectionDeps,
  billingLedger,
  detectBillingModeForHarness,
  detectOpencodeBillingMode,
} from "../src/shared/billing-mode.js";

const PRICED_MODELS = new Set(["gpt-5", "claude-opus-4-5"]);

function deps(
  overrides: Partial<BillingModeDetectionDeps> = {}
): BillingModeDetectionDeps {
  return {
    env: {},
    fileExists: (): boolean => false,
    homeDir: "/home/tester",
    isPricedModel: (model: string): boolean => PRICED_MODELS.has(model),
    ...overrides,
  };
}

test("ISS-5445: a PRICED-model OpenCode session is metered API spend, not subscription", () => {
  const mode = detectOpencodeBillingMode(deps({ model: "gpt-5" }));
  assert.equal(mode, "api");
  assert.equal(billingLedger(mode), "metered");
  assert.notEqual(billingLedger(mode), "subscription");
});

test("ISS-5445: an UNPRICEABLE-model OpenCode session degrades to unknown, never to a guess", () => {
  for (const model of ["opencode-default", "some-local-llama", "grok-code"]) {
    const mode = detectOpencodeBillingMode(deps({ model }));
    assert.equal(mode, "unknown", model);
    assert.equal(billingLedger(mode), "unknown", model);
  }
});

test("ISS-5445: absent, blank, or null model evidence yields unknown", () => {
  assert.equal(
    detectOpencodeBillingMode(deps({ model: undefined })),
    "unknown"
  );
  assert.equal(detectOpencodeBillingMode(deps({ model: null })), "unknown");
  assert.equal(detectOpencodeBillingMode(deps({ model: "   " })), "unknown");
});

test("ISS-5445: an absent priceability probe degrades to unknown and never throws", () => {
  const withoutProbe: BillingModeDetectionDeps = {
    env: {},
    fileExists: (): boolean => false,
    homeDir: "/home/tester",
    model: "gpt-5",
  };
  assert.doesNotThrow(() => detectOpencodeBillingMode(withoutProbe));
  assert.equal(detectOpencodeBillingMode(withoutProbe), "unknown");
});

test("ISS-5445: the harness no longer decides — same harness, two ledgers", () => {
  const priced = detectBillingModeForHarness(
    "opencode",
    deps({ model: "gpt-5" })
  );
  const unpriced = detectBillingModeForHarness(
    "opencode",
    deps({ model: "opencode-default" })
  );
  assert.equal(billingLedger(priced), "metered");
  assert.equal(billingLedger(unpriced), "unknown");
  assert.notEqual(billingLedger(priced), billingLedger(unpriced));
});

test("ISS-5445: model evidence does NOT leak into the credential-based detectors", () => {
  const priced = deps({ model: "gpt-5" });
  assert.equal(
    detectBillingModeForHarness("claude", {
      ...priced,
      env: { ANTHROPIC_API_KEY: "sk-ant-x" },
    }),
    "api"
  );
  assert.equal(detectBillingModeForHarness("claude", priced), "unknown");
  assert.equal(detectBillingModeForHarness("cursor", priced), "cursor_pro");
  assert.equal(detectBillingModeForHarness("copilot", priced), "copilot_seat");
  assert.equal(detectBillingModeForHarness("codex", priced), "unknown");
});

test("ISS-5445: the legacy stored `opencode` value stays valid and unknown-ledger", () => {
  assert.equal(billingLedger("opencode"), "unknown");
});
