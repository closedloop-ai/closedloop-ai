import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
  OnboardingHarness,
  OnboardingHarnessOutcome,
  OnboardingInventoryCompleteness,
  OnboardingInventoryStatus,
} from "../src/shared/onboarding-local-state-contract.js";
import { parseOnboardingLocalState } from "../src/shared/onboarding-local-state-parse.js";
import {
  ANALYSIS_ETA_CONTRACT_VERSION,
  AnalysisEtaConfidence,
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
} from "../src/shared/transcript-analysis-eta-contract.js";

const ETA = {
  contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
  inventoryRevision: 3,
  kind: AnalysisEtaKind.Calculating,
  retainedSampleCount: 0,
  activeElapsedMs: 0,
};

const MEASURED_ETA = {
  contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
  inventoryRevision: 3,
  kind: AnalysisEtaKind.Measured,
  remainingMs: 90_000,
  rawRemainingMs: 88_000,
  remainingBytes: 2048,
  throughputBytesPerMs: 0.023,
  confidence: AnalysisEtaConfidence.Established,
  retainedSampleCount: 12,
  activeElapsedMs: 30_000,
};

function measuredPayload(
  inventoryOverrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
    computeTargetId: "ct-01",
    inventory: {
      status: OnboardingInventoryStatus.Measured,
      inventoryRevision: 3,
      parseCompleteness: OnboardingInventoryCompleteness.Complete,
      uploadCompleteness: OnboardingInventoryCompleteness.Partial,
      discoveredBytes: 4096,
      eligibleParseBytes: 4096,
      excludedBytes: 0,
      physicalBytes: 4096,
      attributableRawBytes: 4096,
      enumeratedHarnesses: [OnboardingHarness.Claude, OnboardingHarness.Codex],
      evidence: [
        {
          harness: OnboardingHarness.Claude,
          outcome: OnboardingHarnessOutcome.Measured,
        },
      ],
      ...inventoryOverrides,
    },
    analysisEta: ETA,
  };
}

describe("onboarding local-state wire parse (ISS-8376)", () => {
  test("the contract version is pinned at 2", () => {
    assert.equal(ONBOARDING_LOCAL_STATE_CONTRACT_VERSION, 2);
  });

  test("a well-formed measured payload parses", () => {
    const parsed = parseOnboardingLocalState(measuredPayload());

    assert.notEqual(parsed, null);
    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    assert.equal(parsed?.computeTargetId, "ct-01");
  });

  test("a malformed session-count list withdraws only the counts, keeping the measurement", () => {
    const parsed = parseOnboardingLocalState(
      measuredPayload({
        sessionsByHarness: [
          { harness: OnboardingHarness.Claude, sessionCount: -1 },
        ],
      })
    );

    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    if (parsed?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(parsed.inventory.sessionsByHarness, undefined);
    assert.equal(parsed.inventory.discoveredBytes, 4096);
    assert.equal(parsed.inventory.eligibleParseBytes, 4096);
  });

  test("the parse position survives the boundary, and an impossible one withdraws alone (ISS-10624)", () => {
    const carried = parseOnboardingLocalState(
      measuredPayload({ parsedBytes: 1024 })
    );
    assert.equal(carried?.inventory.status, OnboardingInventoryStatus.Measured);
    if (carried?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(carried.inventory.parsedBytes, 1024);

    const impossible = parseOnboardingLocalState(
      measuredPayload({ parsedBytes: -1 })
    );
    assert.equal(
      impossible?.inventory.status,
      OnboardingInventoryStatus.Measured
    );
    if (impossible?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(impossible.inventory.parsedBytes, undefined);
    assert.equal(impossible.inventory.eligibleParseBytes, 4096);
  });

  test("a payload from a main process that sends no parse position still parses whole", () => {
    const parsed = parseOnboardingLocalState(measuredPayload());

    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    if (parsed?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(parsed.inventory.parsedBytes, undefined);
    assert.equal(parsed.inventory.eligibleParseBytes, 4096);
  });

  test("a duplicate-harness session list withdraws the counts, keeping the measurement", () => {
    const parsed = parseOnboardingLocalState(
      measuredPayload({
        sessionsByHarness: [
          { harness: OnboardingHarness.Claude, sessionCount: 40 },
          { harness: OnboardingHarness.Claude, sessionCount: 3 },
        ],
      })
    );

    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    if (parsed?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(parsed.inventory.sessionsByHarness, undefined);
    assert.equal(parsed.inventory.discoveredBytes, 4096);
  });

  test("two DIFFERENT harnesses in the session list are kept — the control for the duplicate case", () => {
    const parsed = parseOnboardingLocalState(
      measuredPayload({
        sessionsByHarness: [
          { harness: OnboardingHarness.Claude, sessionCount: 40 },
          { harness: OnboardingHarness.Codex, sessionCount: 3 },
        ],
      })
    );

    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    if (parsed?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(parsed.inventory.sessionsByHarness?.length, 2);
  });

  test("a payload with no session-count field at all still parses — an older build's shape", () => {
    const parsed = parseOnboardingLocalState(measuredPayload());

    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
    if (parsed?.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(Object.hasOwn(parsed.inventory, "sessionsByHarness"), false);
    assert.equal(parsed.inventory.discoveredBytes, 4096);
    assert.equal(parsed.inventory.eligibleParseBytes, 4096);
  });

  for (const [label, value] of [
    ["negative", -1],
    ["non-finite", Number.NaN],
    ["fractional", 1.5],
    ["past the safe-integer range", Number.MAX_SAFE_INTEGER + 2],
  ] as const) {
    test(`a ${label} byte count degrades to no measurement, never a clamped one`, () => {
      const parsed = parseOnboardingLocalState(
        measuredPayload({ discoveredBytes: value })
      );

      assert.notEqual(parsed, null, "the envelope is still usable");
      assert.equal(
        parsed?.inventory.status,
        OnboardingInventoryStatus.Unavailable,
        "an impossible byte count must not survive as a rendered total"
      );
      assert.equal(
        Object.hasOwn(parsed?.inventory ?? {}, "discoveredBytes"),
        false
      );
    });
  }

  test("an unknown field from a newer main is tolerated, not rejected", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      somethingTheFutureAdded: { nested: true },
    });

    assert.notEqual(parsed, null);
    assert.equal(parsed?.inventory.status, OnboardingInventoryStatus.Measured);
  });

  test("an older main that omits the optional identity still parses", () => {
    const payload = measuredPayload();
    payload.computeTargetId = undefined;

    const parsed = parseOnboardingLocalState(payload);

    assert.notEqual(parsed, null);
    assert.equal(parsed?.computeTargetId, undefined);
  });

  test("a null identity from a skewed peer degrades to absent, not to a value", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      computeTargetId: null,
    });

    assert.notEqual(parsed, null);
    assert.equal(Object.hasOwn(parsed ?? {}, "computeTargetId"), false);
  });

  test("an unavailable inventory parses without carrying any count", () => {
    const parsed = parseOnboardingLocalState({
      contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
      inventory: { status: OnboardingInventoryStatus.Unavailable },
      analysisEta: ETA,
    });

    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
  });

  test("a payload from a future contract version is still read, not refused", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION + 1,
    });

    assert.notEqual(parsed, null);
    assert.equal(
      parsed?.contractVersion,
      ONBOARDING_LOCAL_STATE_CONTRACT_VERSION + 1
    );
  });

  test("a bad inventory withdraws the estimate that came with it", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload({ discoveredBytes: -1 }),
      analysisEta: { ...ETA, kind: AnalysisEtaKind.Complete },
    });

    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
    assert.notEqual(
      parsed?.analysisEta.kind,
      AnalysisEtaKind.Complete,
      "a withdrawn measurement cannot leave a completion claim behind"
    );
  });

  test("salvage never fabricates the half a payload never had", () => {
    assert.equal(
      parseOnboardingLocalState({
        contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
        inventory: { status: OnboardingInventoryStatus.Measured },
      }),
      null
    );
  });

  test("a measured ETA keeps every optional field across the boundary", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: {
        contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
        inventoryRevision: 3,
        kind: AnalysisEtaKind.Measured,
        remainingMs: 42_000,
        rawRemainingMs: 41_000,
        remainingBytes: 1024,
        throughputBytesPerMs: 2.5,
        confidence: "established",
        retainedSampleCount: 12,
        activeElapsedMs: 8000,
      },
    });

    assert.equal(parsed?.analysisEta.remainingMs, 42_000);
    assert.equal(parsed?.analysisEta.remainingBytes, 1024);
    assert.equal(parsed?.analysisEta.confidence, "established");
    assert.equal(parsed?.analysisEta.retainedSampleCount, 12);
  });

  test("an unrecognized ETA kind withdraws the estimate, keeping the inventory", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: { ...ETA, kind: "something-the-future-added" },
    });

    assert.notEqual(parsed, null);
    assert.equal(parsed?.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Measured,
      "a measurement this build CAN read must survive an estimate it cannot"
    );
  });

  test("a `measured` estimate missing the members it promises is withdrawn", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: {
        contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
        inventoryRevision: 3,
        kind: AnalysisEtaKind.Measured,
      },
    });

    assert.notEqual(parsed, null);
    assert.equal(parsed?.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(parsed?.analysisEta.remainingMs, undefined);
    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Measured,
      "the measurement survives an estimate that could not be believed"
    );
  });

  test("a `measured` estimate carrying an impossible number is withdrawn", () => {
    for (const remainingMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const parsed = parseOnboardingLocalState({
        ...measuredPayload(),
        analysisEta: { ...MEASURED_ETA, remainingMs },
      });

      assert.equal(
        parsed?.analysisEta.kind,
        AnalysisEtaKind.Unavailable,
        `remainingMs ${String(remainingMs)} must not reach a countdown`
      );
    }
  });

  test("a well-formed `measured` estimate crosses intact", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: MEASURED_ETA,
    });

    assert.equal(parsed?.analysisEta.kind, AnalysisEtaKind.Measured);
    assert.equal(parsed?.analysisEta.remainingMs, 90_000);
  });

  test("a withdrawn estimate keeps the revision that ordered it", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: { ...ETA, kind: "something-the-future-added" },
    });

    assert.equal(parsed?.analysisEta.inventoryRevision, 3);
  });

  test("an estimate and an inventory naming different sweeps withdraw together", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: { ...ETA, inventoryRevision: Number.MAX_SAFE_INTEGER },
    });

    assert.notEqual(parsed, null);
    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
    assert.equal(parsed?.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      parsed?.analysisEta.inventoryRevision,
      0,
      "the sentinel, so the next coherent payload is not read as superseded"
    );
  });

  test("a `kind` naming a prototype member withdraws rather than throwing", () => {
    const payload = JSON.parse(
      '{"kind":"__proto__","contractVersion":1,"inventoryRevision":3}'
    );

    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: payload,
    });

    assert.equal(parsed?.analysisEta.kind, AnalysisEtaKind.Unavailable);
  });

  test("an `unavailable` estimate whose reason is a newer main's still crosses", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: {
        ...ETA,
        kind: AnalysisEtaKind.Unavailable,
        reason: "a-reason-the-future-added",
      },
    });

    assert.equal(parsed?.analysisEta.reason, "a-reason-the-future-added");
  });

  test("an `unavailable` estimate with no reason at all is withdrawn", () => {
    const parsed = parseOnboardingLocalState({
      ...measuredPayload(),
      analysisEta: {
        contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
        inventoryRevision: 3,
        kind: AnalysisEtaKind.Unavailable,
      },
    });

    assert.equal(
      parsed?.analysisEta.reason,
      AnalysisEtaUnavailableReason.ProgressIndeterminate
    );
  });

  test("a non-object and a structurally wrong payload are refused outright", () => {
    assert.equal(parseOnboardingLocalState(null), null);
    assert.equal(parseOnboardingLocalState("nope"), null);
    assert.equal(parseOnboardingLocalState({ contractVersion: 1 }), null);
  });
});
