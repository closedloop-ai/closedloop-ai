import {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSyncLaneGiveUpAnnouncement,
  reportSyncLaneGaveUp,
} from "../src/main/telemetry/sync-lane-give-up-telemetry.js";
import {
  type GiveUpTelemetryCapture,
  installGiveUpTelemetryCapture,
  resetGiveUpTelemetryCapture,
} from "./sync-lane-give-up-telemetry-fixtures.js";

const GAVE_UP = "sync.lane.gave_up";

let capture: GiveUpTelemetryCapture;

beforeEach(() => {
  clearSyncLaneGiveUpAnnouncement(SyncLane.ComponentInventory);
  capture = installGiveUpTelemetryCapture();
});

afterEach(() => {
  resetGiveUpTelemetryCapture();
  vi.restoreAllMocks();
});

describe("give-up diagnostics refuse a value that is not a measurement", () => {
  function gaveUpWithStalledFor(stalledForMs: number) {
    reportSyncLaneGaveUp({
      lane: SyncLane.ComponentInventory,
      reason: SyncReason.TransportError,
      source: LaneGiveUpSource.EnvironmentalGate,
      stalledForMs,
      itemsOwed: null,
      deadLetteredCount: null,
    });
    return capture.categoriesOf(GAVE_UP)[0];
  }

  it("OMITS a NaN duration rather than reporting an instant give-up", () => {
    const gaveUp = gaveUpWithStalledFor(Number.NaN);

    expect(gaveUp?.diagnostics?.syncLaneGaveUp).toEqual({
      lane: SyncLane.ComponentInventory,
      reason: SyncReason.TransportError,
      source: LaneGiveUpSource.EnvironmentalGate,
    });
    expect(
      Object.hasOwn(gaveUp?.diagnostics?.syncLaneGaveUp ?? {}, "stalledForMs")
    ).toBe(false);
    expect(gaveUp?.message).toContain("an UNMEASURED interval");
    expect(gaveUp?.message).not.toContain("after 0min");
  });

  it("OMITS a negative duration rather than clamping it to zero", () => {
    const gaveUp = gaveUpWithStalledFor(-1);

    expect(gaveUp?.diagnostics?.syncLaneGaveUp?.stalledForMs).toBeUndefined();
    expect(gaveUp?.message).toContain("an UNMEASURED interval");
  });

  it("keeps a real duration, rounded", () => {
    expect(
      gaveUpWithStalledFor(86_400_000.4)?.diagnostics?.syncLaneGaveUp
        ?.stalledForMs
    ).toBe(86_400_000);
  });

  it("OMITS a magnitude past the safe-integer range", () => {
    const gaveUp = gaveUpWithStalledFor(Number.MAX_SAFE_INTEGER + 1);

    expect(gaveUp?.diagnostics?.syncLaneGaveUp?.stalledForMs).toBeUndefined();
    expect(gaveUp?.message).toContain("an UNMEASURED interval");
  });

  it("keeps the safe-integer boundary itself", () => {
    expect(
      gaveUpWithStalledFor(Number.MAX_SAFE_INTEGER)?.diagnostics?.syncLaneGaveUp
        ?.stalledForMs
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
});
