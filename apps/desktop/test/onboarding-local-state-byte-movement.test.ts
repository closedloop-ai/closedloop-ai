import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createOnboardingLocalStateSource } from "../src/main/onboarding/onboarding-local-state-source.js";
import type { TranscriptByteInventory } from "../src/main/transcript-sync/transcript-byte-inventory-types.js";
import { TranscriptSourceHarness } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  OnboardingInventoryStatus,
  type OnboardingInventoryWire,
  type OnboardingLocalStateWire,
} from "../src/shared/onboarding-local-state-contract.js";
import {
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
  AnalysisParserActivity,
} from "../src/shared/transcript-analysis-eta-contract.js";
import {
  inventory as etaInventory,
  testClock,
} from "./transcript-analysis-eta-fixtures.js";

function measuredInventoryOf(
  snapshot: OnboardingLocalStateWire
): Extract<
  OnboardingInventoryWire,
  { status: typeof OnboardingInventoryStatus.Measured }
> {
  if (snapshot.inventory.status !== OnboardingInventoryStatus.Measured) {
    throw new Error(
      `expected a measured inventory, got ${snapshot.inventory.status}`
    );
  }
  return snapshot.inventory;
}

describe("onboarding local-state source: byte movement (ISS-8346)", () => {
  const CORPUS_BYTES = 10_000_000;
  const SAMPLE_COUNT = 7;
  const SAMPLE_BYTES = 200_000;
  const SAMPLE_MS = 500;

  async function drivenSource(
    overrides: Partial<TranscriptByteInventory> = {}
  ) {
    const clock = testClock();
    const inventory: TranscriptByteInventory = {
      ...etaInventory({ eligibleParseBytes: CORPUS_BYTES }),
      ...overrides,
    };
    const askedWith: (readonly TranscriptSourceHarness[])[] = [];
    let remainingBytes: number | null = inventory.eligibleParseBytes;
    let activity: AnalysisParserActivity = AnalysisParserActivity.Running;
    const source = createOnboardingLocalStateSource({
      analysisEtaDeps: { clock: clock.clock },
      getComputeTargetId: () => "ct-01",
      readParseProgress: (harnesses) => {
        askedWith.push(harnesses);
        return { activity, remainingBytes };
      },
      runSweep: async () => inventory,
      transcriptStateDir: () => "/tmp/iss-8346",
    });
    source.read();
    await Promise.resolve();
    await Promise.resolve();
    return {
      askedWith,
      read: () => source.read(),
      step: () => {
        clock.advance(SAMPLE_MS);
        if (remainingBytes !== null) {
          remainingBytes -= SAMPLE_BYTES;
        }
        return source.read();
      },
      setActivity: (next: AnalysisParserActivity) => {
        activity = next;
      },
      setRemaining: (next: number | null) => {
        remainingBytes = next;
      },
    };
  }

  test("a machine mid-import earns a measured minute count", async () => {
    const driven = await drivenSource();

    assert.equal(driven.read().analysisEta.kind, AnalysisEtaKind.Calculating);
    let snapshot = driven.read();
    for (let index = 0; index < SAMPLE_COUNT; index += 1) {
      snapshot = driven.step();
    }

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Measured);
    if (snapshot.analysisEta.kind !== AnalysisEtaKind.Measured) {
      return;
    }
    assert.equal(
      snapshot.analysisEta.remainingBytes,
      CORPUS_BYTES - SAMPLE_COUNT * SAMPLE_BYTES,
      "the remainder is the corpus minus what the importer actually landed"
    );
    const { remainingMs } = snapshot.analysisEta;
    assert.ok(
      typeof remainingMs === "number" && remainingMs > 0,
      `a stated estimate is a real duration: ${JSON.stringify(snapshot.analysisEta)}`
    );
  });

  test("the estimate completes once the importer has nothing left to parse", async () => {
    const driven = await drivenSource();
    driven.read();

    driven.setRemaining(0);

    assert.equal(driven.read().analysisEta.kind, AnalysisEtaKind.Complete);
  });

  test("an already-imported machine completes without ever being measured", async () => {
    const driven = await drivenSource();
    driven.setRemaining(0);

    assert.equal(driven.read().analysisEta.kind, AnalysisEtaKind.Complete);
  });

  test("a remainder nobody measured withdraws the estimate instead of completing it", async () => {
    const driven = await drivenSource();
    driven.read();

    driven.setRemaining(null);
    const snapshot = driven.read();

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      snapshot.analysisEta.reason,
      AnalysisEtaUnavailableReason.ProgressIndeterminate
    );
  });

  test("the estimate recovers once a withdrawn remainder becomes measurable", async () => {
    const driven = await drivenSource();
    driven.setRemaining(null);
    assert.equal(driven.read().analysisEta.kind, AnalysisEtaKind.Unavailable);

    driven.setRemaining(CORPUS_BYTES);
    assert.equal(driven.read().analysisEta.kind, AnalysisEtaKind.Calculating);

    let snapshot = driven.read();
    for (let index = 0; index < SAMPLE_COUNT; index += 1) {
      snapshot = driven.step();
    }

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Measured);
  });

  test("the inventory carries the parse lane's own position from the first read, while the estimate is still calculating (ISS-10624)", async () => {
    const driven = await drivenSource();

    const first = driven.read();
    assert.equal(first.analysisEta.kind, AnalysisEtaKind.Calculating);
    assert.equal(measuredInventoryOf(first).parsedBytes, 0);

    const moved = driven.step();
    assert.equal(moved.analysisEta.kind, AnalysisEtaKind.Calculating);
    assert.equal(measuredInventoryOf(moved).parsedBytes, SAMPLE_BYTES);
    assert.equal(measuredInventoryOf(moved).eligibleParseBytes, CORPUS_BYTES);
  });

  test("no position is transported when the lane cannot state one", async () => {
    const driven = await drivenSource();
    driven.step();
    assert.equal(measuredInventoryOf(driven.read()).parsedBytes, SAMPLE_BYTES);

    driven.setRemaining(null);
    const withdrawn = driven.read();

    assert.equal(
      Object.hasOwn(measuredInventoryOf(withdrawn), "parsedBytes"),
      false
    );
  });

  test("a paused import stops the countdown and says so", async () => {
    const driven = await drivenSource();
    driven.read();

    driven.setActivity(AnalysisParserActivity.Paused);
    const snapshot = driven.read();

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      snapshot.analysisEta.reason,
      AnalysisEtaUnavailableReason.Paused
    );
  });

  test("a failed import stops the countdown and says so", async () => {
    const driven = await drivenSource();
    driven.read();

    driven.setActivity(AnalysisParserActivity.Failed);
    const snapshot = driven.read();

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Unavailable);
    assert.equal(
      snapshot.analysisEta.reason,
      AnalysisEtaUnavailableReason.Failed
    );
  });

  test("the producer is asked only about the harnesses the sweep counted", async () => {
    const driven = await drivenSource({
      enumeratedHarnesses: [
        TranscriptSourceHarness.Claude,
        TranscriptSourceHarness.Codex,
      ],
    });
    driven.read();

    assert.ok(driven.askedWith.length > 0, "the producer was asked at all");
    for (const harnesses of driven.askedWith) {
      assert.deepEqual(
        [...harnesses],
        [TranscriptSourceHarness.Claude, TranscriptSourceHarness.Codex]
      );
    }
  });

  test("a remainder larger than the corpus never reports negative progress", async () => {
    const driven = await drivenSource();

    driven.setRemaining(CORPUS_BYTES * 2);
    const snapshot = driven.read();

    assert.equal(snapshot.analysisEta.kind, AnalysisEtaKind.Calculating);
  });

  test("progress never walks backwards when the pending set grows", async () => {
    const driven = await drivenSource();
    driven.read();
    driven.setRemaining(CORPUS_BYTES / 2);
    const halfway = driven.read();

    driven.setRemaining(CORPUS_BYTES - 1);
    const afterDiscovery = driven.read();

    assert.equal(halfway.analysisEta.kind, AnalysisEtaKind.Calculating);
    assert.equal(afterDiscovery.analysisEta.kind, AnalysisEtaKind.Calculating);
    assert.equal(
      afterDiscovery.analysisEta.inventoryRevision,
      halfway.analysisEta.inventoryRevision
    );
  });
});
