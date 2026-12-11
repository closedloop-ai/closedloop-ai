import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { resetKeychainCredentialCache } from "../src/main/cost/anthropic-keychain.js";
import { cleanupTempDirs } from "./normalized-session-test-utils.js";
import {
  FAKE_SECURITY_SUITE_TIMEOUT_MS,
  type FakeSecurity,
  FakeSecurityMode,
  installFakeSecurity,
  resetFakeSecurity,
} from "./support/fake-security-binary.js";
import {
  BranchUsageRead,
  GROUP_COST_USD,
  isolateClaudeBillingEnv,
  observeLiveClaudeRequest,
  readBranchBillingModes,
  readSessionsUsage,
  restorePlatform,
  stubPlatform,
  unbindTelemetry,
} from "./support/keychain-probe-surfaces.js";

vi.mock("node:child_process", async (importOriginal) => {
  const { redirectSecurityBinary } = await import(
    "./support/fake-security-binary.js"
  );
  return redirectSecurityBinary(await importOriginal());
});

let fake: FakeSecurity;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

beforeEach(() => {
  resetKeychainCredentialCache();
  isolateClaudeBillingEnv();
  stubPlatform("darwin");
  fake = installFakeSecurity(FakeSecurityMode.Handshake);
});

afterEach(async () => {
  clearTimeout(releaseTimer);
  unbindTelemetry();
  vi.unstubAllEnvs();
  restorePlatform();
  resetFakeSecurity();
  resetKeychainCredentialCache();
  await cleanupTempDirs();
});

function queueRelease(): void {
  releaseTimer = setTimeout(fake.release, 0);
}

function probeHandshake(): { started: boolean; acked: boolean } {
  return { started: fake.started(), acked: fake.acked() };
}

const YIELDED = { started: true, acked: true } as const;
const HELD_MESSAGE =
  "security finished without seeing the release: the probe held the main event loop";

describe("the Keychain probe yields the main event loop", {
  timeout: FAKE_SECURITY_SUITE_TIMEOUT_MS,
}, () => {
  test("live-session GenAI telemetry", async () => {
    queueRelease();

    const shipped = await observeLiveClaudeRequest();

    assert.deepEqual(probeHandshake(), YIELDED, HELD_MESSAGE);
    assert.equal(shipped.costUsd, undefined);
  });

  test("Sessions usage summary", async () => {
    queueRelease();

    const summary = await readSessionsUsage("unknown");

    assert.deepEqual(probeHandshake(), YIELDED, HELD_MESSAGE);
    assert.equal(summary.subscriptionEstimatedCost, GROUP_COST_USD);
  });

  for (const read of Object.values(BranchUsageRead)) {
    test(`Branches usage ${read}`, async () => {
      queueRelease();

      const modes = await readBranchBillingModes(read, "unknown");

      assert.deepEqual(probeHandshake(), YIELDED, HELD_MESSAGE);
      assert.deepEqual(modes, ["subscription_unknown"]);
    });
  }
});
