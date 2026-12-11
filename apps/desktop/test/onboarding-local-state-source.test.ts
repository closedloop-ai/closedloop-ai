import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  createOnboardingLocalStateSource,
  INVENTORY_PROJECTION_WITNESS,
} from "../src/main/onboarding/onboarding-local-state-source.js";
import {
  type TranscriptByteInventory,
  TranscriptHarnessOutcome,
  TranscriptInventoryCompleteness,
} from "../src/main/transcript-sync/transcript-byte-inventory-types.js";
import { TranscriptSourceHarness } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  ONBOARDING_INVENTORY_NO_REVISION,
  ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
  OnboardingHarness,
  OnboardingInventoryStatus,
} from "../src/shared/onboarding-local-state-contract.js";
import {
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
} from "../src/shared/transcript-analysis-eta-contract.js";

const NEVER = () =>
  new Promise<TranscriptByteInventory | null>(() => undefined);

function inventoryAt(
  inventoryRevision: number,
  overrides: Partial<TranscriptByteInventory> = {}
): TranscriptByteInventory {
  return {
    inventoryRevision,
    parseCompleteness: TranscriptInventoryCompleteness.Complete,
    uploadCompleteness: TranscriptInventoryCompleteness.Complete,
    evidence: [
      {
        harness: TranscriptSourceHarness.Claude,
        outcome: TranscriptHarnessOutcome.Measured,
      },
    ],
    impairments: [],
    enumeratedHarnesses: [TranscriptSourceHarness.Claude],
    discoveredBytes: 2048,
    eligibleParseBytes: 2048,
    excludedBytes: 0,
    exclusionsByReason: {} as TranscriptByteInventory["exclusionsByReason"],
    physicalBytes: 2048,
    attributableRawBytes: 2048,
    eligibleFiles: [],
    sessionsByHarness: [],
    uploadExclusionsByReason:
      {} as TranscriptByteInventory["uploadExclusionsByReason"],
    ...overrides,
  };
}

function makeSource(
  runSweep: (stateDir: string) => Promise<TranscriptByteInventory | null>,
  getComputeTargetId: () => string | null = () => "ct-01"
) {
  return createOnboardingLocalStateSource({
    transcriptStateDir: () => "/tmp/iss-8376",
    getComputeTargetId,
    runSweep,
  });
}

describe("onboarding local-state source (ISS-8376)", () => {
  test("a read before the sweep lands reports no measurement, never a zero", () => {
    const snapshot = makeSource(NEVER).read();

    assert.equal(
      snapshot.contractVersion,
      ONBOARDING_LOCAL_STATE_CONTRACT_VERSION
    );
    assert.equal(
      snapshot.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
    assert.equal(Object.hasOwn(snapshot.inventory, "discoveredBytes"), false);
    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      snapshot.analysisEta.reason,
      AnalysisEtaUnavailableReason.ProgressIndeterminate
    );
  });

  test("the pre-sweep revision is a sentinel a real inventory always outranks", async () => {
    const source = makeSource(async () => inventoryAt(1));

    const before = source.read();
    assert.equal(
      before.analysisEta.inventoryRevision,
      ONBOARDING_INVENTORY_NO_REVISION
    );

    await Promise.resolve();
    await Promise.resolve();
    const after = source.read();

    assert.ok(
      after.analysisEta.inventoryRevision >
        before.analysisEta.inventoryRevision,
      "the real inventory must outrank the pre-sweep sentinel"
    );
  });

  test("the sweep runs at most once, however many times it is read", async () => {
    let sweeps = 0;
    const source = makeSource(() => {
      sweeps += 1;
      return Promise.resolve(inventoryAt(1));
    });

    source.read();
    source.read();
    await Promise.resolve();
    source.read();
    source.read();

    assert.equal(sweeps, 1);
  });

  test("a sweep that cannot measure degrades to no measurement, not a zero", async () => {
    const source = makeSource(async () => null);

    source.read();
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = source.read();

    assert.equal(
      snapshot.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Unavailable);
  });

  test("a sweep that rejects is contained and still answers", async () => {
    const source = makeSource(() => Promise.reject(new Error("worker died")));

    source.read();
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = source.read();

    assert.equal(
      snapshot.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
  });

  test("a measured sweep is projected, and the two revisions agree", async () => {
    const source = makeSource(async () => inventoryAt(4));

    source.read();
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = source.read();

    assert.equal(snapshot.inventory.status, OnboardingInventoryStatus.Measured);
    if (snapshot.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.equal(snapshot.inventory.discoveredBytes, 2048);
    assert.equal(snapshot.inventory.inventoryRevision, 4);
    assert.equal(
      snapshot.analysisEta.inventoryRevision,
      snapshot.inventory.inventoryRevision
    );
  });

  test("the measured payload carries exactly the keys the witness names", async () => {
    const source = makeSource(() => Promise.resolve(inventoryAt(1)));
    source.read();
    await Promise.resolve();
    await Promise.resolve();

    const { inventory } = source.read();

    assert.deepEqual(
      Object.keys(inventory)
        .filter((key) => key !== "status")
        .sort(),
      Object.keys(INVENTORY_PROJECTION_WITNESS).sort()
    );
  });

  test("the projection drops the fields that are user data or diagnostic", async () => {
    const source = makeSource(async () => inventoryAt(1));
    source.read();
    await Promise.resolve();
    await Promise.resolve();

    const { inventory } = source.read();

    for (const omitted of [
      "eligibleFiles",
      "impairments",
      "exclusionsByReason",
      "uploadExclusionsByReason",
    ]) {
      assert.equal(
        Object.hasOwn(inventory, omitted),
        false,
        `${omitted} must not cross the wire`
      );
    }
  });

  test("the malformed-reply reporter reaches the sweep runner", async () => {
    const reported: string[] = [];
    const source = createOnboardingLocalStateSource({
      transcriptStateDir: () => "/tmp/iss-8376",
      getComputeTargetId: () => "ct-01",
      runSweep: (_stateDir, options) => {
        options.onMalformedReply?.();
        return Promise.resolve(null);
      },
      onMalformedSweepReply: () => reported.push("malformed"),
    });

    source.read();
    await Promise.resolve();

    assert.deepEqual(reported, ["malformed"]);
  });

  test("with no byte-movement producer the estimate is exactly three states", async () => {
    const served = async (
      overrides: Partial<TranscriptByteInventory>
    ): Promise<string> => {
      const source = makeSource(async () => inventoryAt(1, overrides));
      source.read();
      await Promise.resolve();
      await Promise.resolve();
      return source.read().analysisEta.kind;
    };

    assert.equal(
      await served({
        parseCompleteness: TranscriptInventoryCompleteness.Unavailable,
      }),
      AnalysisEtaKind.Unavailable
    );
    assert.equal(
      await served({
        parseCompleteness: TranscriptInventoryCompleteness.Partial,
      }),
      AnalysisEtaKind.Calculating
    );
    assert.equal(
      await served({ eligibleParseBytes: 0 }),
      AnalysisEtaKind.Complete
    );
    assert.equal(await served({}), AnalysisEtaKind.Calculating);
  });

  test("the projection maps sessionsByHarness through the wire harness vocabulary", async () => {
    const source = makeSource(async () =>
      inventoryAt(1, {
        sessionsByHarness: [
          { harness: TranscriptSourceHarness.Codex, sessionCount: 3 },
        ],
      })
    );

    source.read();
    await Promise.resolve();
    await Promise.resolve();
    const snapshot = source.read();

    assert.equal(snapshot.inventory.status, OnboardingInventoryStatus.Measured);
    if (snapshot.inventory.status !== OnboardingInventoryStatus.Measured) {
      return;
    }
    assert.deepEqual(snapshot.inventory.sessionsByHarness, [
      { harness: OnboardingHarness.Codex, sessionCount: 3 },
    ]);
  });

  test("an absent compute target is omitted, and an attemptId is echoed", () => {
    const source = makeSource(NEVER, () => null);

    const snapshot = source.read("attempt-9");

    assert.equal(Object.hasOwn(snapshot, "computeTargetId"), false);
    assert.equal(snapshot.attemptId, "attempt-9");
  });
});
