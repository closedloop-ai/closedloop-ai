import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { IngestProgressReport } from "../src/main/collectors/engine/collector-manager-ingest-progress.js";
import {
  PARSE_PROGRESS_UNMEASURED,
  readOnboardingParseProgress,
} from "../src/main/onboarding/onboarding-parse-progress.js";
import { SourceTimeoutStage } from "../src/shared/ingest-quarantine-contract.js";
import { AnalysisParserActivity } from "../src/shared/transcript-analysis-eta-contract.js";

const MIB = 1024 * 1024;

function reportWith(
  overrides: Partial<IngestProgressReport> = {}
): IngestProgressReport {
  return {
    byHarness: [],
    total: 0,
    processed: 0,
    preparing: false,
    drained: false,
    importParked: false,
    complete: false,
    timedOut: false,
    retriesExhausted: false,
    quarantinedCount: 0,
    quarantinedByStage: {
      [SourceTimeoutStage.Parse]: 0,
      [SourceTimeoutStage.Import]: 0,
    },
    ...overrides,
  };
}

describe("onboarding parse-progress reading (ISS-8346)", () => {
  test("a running import passes its measured remainder straight through", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: 42 * MIB,
      report: reportWith(),
    });

    assert.equal(reading.remainingBytes, 42 * MIB);
    assert.equal(reading.activity, AnalysisParserActivity.Running);
  });

  test("a measured remainder survives every lifecycle flag", () => {
    for (const overrides of [
      { importParked: true },
      { timedOut: true },
      { retriesExhausted: true },
      { complete: true },
    ]) {
      assert.equal(
        readOnboardingParseProgress({
          remainingPendingBytes: 9 * MIB,
          report: reportWith(overrides),
        }).remainingBytes,
        9 * MIB,
        `the remainder survives ${JSON.stringify(overrides)}`
      );
    }
  });

  test("an acknowledged pause is reported as paused, not as progress", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: 1 * MIB,
      report: reportWith({ importParked: true }),
    });

    assert.equal(reading.activity, AnalysisParserActivity.Paused);
  });

  test("a timed-out or retry-exhausted import is reported as failed", () => {
    assert.equal(
      readOnboardingParseProgress({
        remainingPendingBytes: 0,
        report: reportWith({ timedOut: true }),
      }).activity,
      AnalysisParserActivity.Failed
    );
    assert.equal(
      readOnboardingParseProgress({
        remainingPendingBytes: 0,
        report: reportWith({ retriesExhausted: true }),
      }).activity,
      AnalysisParserActivity.Failed
    );
  });

  test("a degraded terminal outranks a pause", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: 3 * MIB,
      report: reportWith({ importParked: true, retriesExhausted: true }),
    });

    assert.equal(reading.activity, AnalysisParserActivity.Failed);
  });

  test("nothing measured while the import is still running states no number", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: null,
      report: reportWith(),
    });

    assert.equal(
      reading.remainingBytes,
      null,
      "the collectors have not opened a pass yet; zero here reads as finished"
    );
  });

  test("nothing measured while a source scan runs states no number", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: null,
      report: reportWith({ complete: true, preparing: true }),
    });

    assert.equal(reading.remainingBytes, null);
  });

  test("nothing measured after a COMPLETED boot import means nothing to parse", () => {
    const reading = readOnboardingParseProgress({
      remainingPendingBytes: null,
      report: reportWith({ complete: true }),
    });

    assert.equal(reading.remainingBytes, 0);
  });

  test("a degraded boot import is not a completed one", () => {
    for (const overrides of [
      { timedOut: true },
      { retriesExhausted: true },
      { importParked: true },
    ]) {
      assert.equal(
        readOnboardingParseProgress({
          remainingPendingBytes: null,
          report: reportWith(overrides),
        }).remainingBytes,
        null,
        `${JSON.stringify(overrides)} must not be read as nothing-to-parse`
      );
    }
  });

  test("no runtime at all states no number and accuses nothing", () => {
    assert.equal(PARSE_PROGRESS_UNMEASURED.remainingBytes, null);
    assert.equal(
      PARSE_PROGRESS_UNMEASURED.activity,
      AnalysisParserActivity.Running
    );
  });
});
