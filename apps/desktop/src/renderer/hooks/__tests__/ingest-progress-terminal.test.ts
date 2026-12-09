import { describe, expect, it } from "vitest";
import {
  isBootImportDegraded,
  isBootImportGiveUpVisible,
  isBootImportSettled,
} from "../ingest-progress-terminal";
import type { IngestProgress } from "../use-ingest-progress";

const RETRIES_EXHAUSTED: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 3,
  preparing: false,
  complete: false,
  retriesExhausted: true,
};

const TIMED_OUT: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 3,
  preparing: false,
  complete: false,
  timedOut: true,
};

const COMPLETE: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 7,
  preparing: false,
  complete: true,
};

describe("isBootImportGiveUpVisible", () => {
  it("is false while the Labs gate is closed, even on a spent budget", () => {
    expect(isBootImportGiveUpVisible(RETRIES_EXHAUSTED, false)).toBe(false);
  });

  it("is true once the gate is open", () => {
    expect(isBootImportGiveUpVisible(RETRIES_EXHAUSTED, true)).toBe(true);
  });

  it("never gates FEA-4156's watchdog timeout, which predates this flag", () => {
    expect(isBootImportGiveUpVisible(TIMED_OUT, false)).toBe(true);
    expect(isBootImportGiveUpVisible(TIMED_OUT, true)).toBe(true);
  });

  it("is false for a completed import on either side of the gate", () => {
    expect(isBootImportGiveUpVisible(COMPLETE, false)).toBe(false);
    expect(isBootImportGiveUpVisible(COMPLETE, true)).toBe(false);
  });

  it("is false before the runtime reports anything", () => {
    expect(isBootImportGiveUpVisible(null, false)).toBe(false);
    expect(isBootImportGiveUpVisible(null, true)).toBe(false);
  });

  it("leaves the terminal FACT ungated for the surfaces that must not hang", () => {
    expect(isBootImportDegraded(RETRIES_EXHAUSTED)).toBe(true);
    expect(isBootImportDegraded(TIMED_OUT)).toBe(true);
    expect(isBootImportDegraded(COMPLETE)).toBe(false);
  });
});

describe("isBootImportSettled", () => {
  it("latches on a spent re-drive budget with no flag in play", () => {
    expect(isBootImportSettled(RETRIES_EXHAUSTED)).toBe(true);
  });

  it("latches on the other two terminals", () => {
    expect(isBootImportSettled(COMPLETE)).toBe(true);
    expect(isBootImportSettled(TIMED_OUT)).toBe(true);
  });

  it("is false before the runtime reports anything", () => {
    expect(isBootImportSettled(null)).toBe(false);
  });

  it("is false for an import still running", () => {
    const importing: IngestProgress = {
      byHarness: [],
      total: 7,
      processed: 3,
      preparing: false,
      complete: false,
    };

    expect(isBootImportSettled(importing)).toBe(false);
  });
});
