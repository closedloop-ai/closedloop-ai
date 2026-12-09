import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  createSessionAnalysisConsentGate,
  hasAgreedToSessionAnalysis,
  SessionAnalysisConsentGate,
} from "../src/main/onboarding/session-analysis-consent-gate.js";
import type { SyncConsentRecord } from "../src/shared/sync-consent.js";

const UNANSWERED: SyncConsentRecord = {
  bound: true,
  organizationId: null,
  tier: null,
};

const ANSWERED_OFF: SyncConsentRecord = {
  bound: true,
  organizationId: null,
  tier: "local",
};

describe("hasAgreedToSessionAnalysis", () => {
  it("withholds agreement on the first-launch seed's explicit not-consented tier", () => {
    assert.equal(agreed(UNANSWERED), false);
  });

  it("reads the recorded Welcome Start agreement as agreement over an unanswered tier", () => {
    assert.equal(agreed(UNANSWERED, { startAgreed: true }), true);
  });

  it("reads any recorded tier as agreement, the lowest level included", () => {
    assert.equal(agreed(ANSWERED_OFF), true);
  });

  it("grandfathers a profile that predates the first-launch tier seed", () => {
    assert.equal(
      hasAgreedToSessionAnalysis({
        getSessionAnalysisAgreed: () => false,
        getSyncConsentRecord: () => UNANSWERED,
        hasSyncObservabilityTierBeenSet: () => false,
      }),
      true
    );
  });
});

describe("SessionAnalysisConsentGate", () => {
  it("stays shut while neither Start nor the sync-policy step is answered", async () => {
    const gate = gateOver(UNANSWERED);

    assert.equal(await settledWithin(gate.whenGranted()), false);
  });

  it("opens as soon as the answer is recorded", async () => {
    let record = UNANSWERED;
    const gate = new SessionAnalysisConsentGate({
      hasAgreedToSessionAnalysis: () => agreed(record),
    });
    const granted = gate.whenGranted();

    record = ANSWERED_OFF;
    gate.reconcile();

    assert.equal(await settledWithin(granted), true);
  });

  it("treats the lowest sync level as consent, not as no answer", async () => {
    const gate = gateOver(ANSWERED_OFF);

    assert.equal(await settledWithin(gate.whenGranted()), true);
  });

  it("never reopens a shut gate on a reconcile that finds no answer", async () => {
    const gate = gateOver(UNANSWERED);
    const granted = gate.whenGranted();

    gate.reconcile();

    assert.equal(await settledWithin(granted), false);
  });

  it("unwinds a pending wait at shutdown as NOT granted", async () => {
    let asked = 0;
    const gate = new SessionAnalysisConsentGate({
      hasAgreedToSessionAnalysis: () => {
        asked += 1;
        return false;
      },
    });
    const granted = gate.whenGranted();

    gate.dispose();

    assert.equal(await settledWithin(granted), true);
    assert.equal(await granted, false);
    assert.equal(asked, 1);
  });

  it("refuses a live restart while the answer is outstanding", () => {
    assert.equal(gateOver(UNANSWERED).isGranted(), false);
  });

  it("refuses a live restart once disposed, however the answer reads", () => {
    const gate = gateOver(ANSWERED_OFF);

    gate.dispose();

    assert.equal(gate.isGranted(), false);
  });
});

function gateOver(record: SyncConsentRecord): SessionAnalysisConsentGate {
  return new SessionAnalysisConsentGate({
    hasAgreedToSessionAnalysis: () => agreed(record),
  });
}

function agreed(
  record: SyncConsentRecord,
  { startAgreed = false }: { startAgreed?: boolean } = {}
): boolean {
  return hasAgreedToSessionAnalysis({
    getSessionAnalysisAgreed: () => startAgreed,
    getSyncConsentRecord: () => record,
    hasSyncObservabilityTierBeenSet: () => true,
  });
}

function settledWithin(promise: Promise<unknown>): Promise<boolean> {
  const pending = Symbol("pending");
  return Promise.race([
    promise.then(() => true),
    Promise.resolve(pending).then(() => false),
  ]);
}

describe("createSessionAnalysisConsentGate", () => {
  it("pre-grants golden mode, which has no reader to ask", async () => {
    const harness = composeOver(UNANSWERED, { isGoldenMode: true });

    harness.gate.startCollectorsWhenAgreed(harness.runtime);

    assert.equal(await startsAfterFlush(harness), 1);
  });

  it("holds the boot import while neither Start nor the sync policy is answered", async () => {
    const harness = composeOver(UNANSWERED);

    harness.gate.startCollectorsWhenAgreed(harness.runtime);

    assert.equal(await startsAfterFlush(harness), 0);
  });

  it("starts the boot import once Welcome's Start agreement is recorded", async () => {
    const harness = composeOver(UNANSWERED);
    harness.gate.startCollectorsWhenAgreed(harness.runtime);

    harness.startAgreed = true;
    harness.gate.reconcile();

    assert.equal(await startsAfterFlush(harness), 1);
  });

  it("starts the boot import once a level write records the answer", async () => {
    const harness = composeOver(UNANSWERED);
    harness.gate.startCollectorsWhenAgreed(harness.runtime);

    harness.record = ANSWERED_OFF;
    harness.gate.reconcile();

    assert.equal(await startsAfterFlush(harness), 1);
  });

  it("does not start the boot import when dispose released the wait", async () => {
    const harness = composeOver(UNANSWERED, { isShuttingDown: false });
    harness.gate.startCollectorsWhenAgreed(harness.runtime);

    harness.gate.dispose();

    assert.equal(await startsAfterFlush(harness), 0);
  });

  it("refuses a live restart while the gate is held, and runs it once granted", () => {
    const harness = composeOver(UNANSWERED);
    let restarts = 0;
    const restart = () => {
      restarts += 1;
      return undefined;
    };

    harness.gate.restartCollectorsIfAgreed(restart);
    assert.equal(restarts, 0);

    harness.record = ANSWERED_OFF;
    harness.gate.restartCollectorsIfAgreed(restart);
    assert.equal(restarts, 1);
  });
});

type ComposedHarness = {
  gate: ReturnType<typeof createSessionAnalysisConsentGate>;
  record: SyncConsentRecord;
  runtime: { startCollectors: () => void };
  startAgreed: boolean;
  starts: () => number;
};

function composeOver(
  record: SyncConsentRecord,
  overrides: { isGoldenMode?: boolean; isShuttingDown?: boolean } = {}
): ComposedHarness {
  let starts = 0;
  const harness = {
    record,
    startAgreed: false,
    runtime: {
      startCollectors: () => {
        starts += 1;
      },
    },
    starts: () => starts,
  } as ComposedHarness;
  harness.gate = createSessionAnalysisConsentGate({
    isGoldenMode: () => overrides.isGoldenMode === true,
    isShuttingDown: () => overrides.isShuttingDown === true,
    logWarning: () => undefined,
    settings: () => ({
      getSessionAnalysisAgreed: () => harness.startAgreed,
      getSyncConsentRecord: () => harness.record,
      hasSyncObservabilityTierBeenSet: () => true,
    }),
  });
  return harness;
}

async function startsAfterFlush(harness: ComposedHarness): Promise<number> {
  await Promise.resolve();
  await Promise.resolve();
  return harness.starts();
}
