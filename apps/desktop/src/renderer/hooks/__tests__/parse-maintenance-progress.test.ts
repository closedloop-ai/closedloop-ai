import { describe, expect, it } from "vitest";
import { parseMaintenanceProgress } from "../parse-maintenance-progress";

describe("parseMaintenanceProgress (ISS-6241)", () => {
  it("round-trips the counts a live rebuild sends", () => {
    expect(
      parseMaintenanceProgress({
        active: true,
        phase: "rebuild",
        processed: 412,
        total: 1299,
      })
    ).toEqual({ active: true, phase: "rebuild", processed: 412, total: 1299 });
  });

  it("keeps the phase but drops both counts when the payload has none", () => {
    const parsed = parseMaintenanceProgress({
      active: true,
      phase: "artifact-links",
    });

    expect(parsed).toEqual({ active: true, phase: "artifact-links" });
    expect(parsed).not.toHaveProperty("processed");
    expect(parsed).not.toHaveProperty("total");
  });

  it.each([
    ["a lone total", { total: 1299 }],
    ["a lone processed", { processed: 412 }],
  ])(
    "drops %s rather than pairing it with a fabricated counterpart",
    (_, half) => {
      const parsed = parseMaintenanceProgress({
        active: true,
        phase: "rebuild",
        ...half,
      });

      expect(parsed).toEqual({ active: true, phase: "rebuild" });
    }
  );

  it("rejects a zero total instead of admitting a 0/0", () => {
    expect(
      parseMaintenanceProgress({
        active: true,
        phase: "rebuild",
        processed: 0,
        total: 0,
      })
    ).toEqual({ active: true, phase: "rebuild" });
  });

  it("rejects a numerator that outruns its denominator", () => {
    expect(
      parseMaintenanceProgress({
        active: true,
        phase: "rebuild",
        processed: 1300,
        total: 1299,
      })
    ).toEqual({ active: true, phase: "rebuild" });
  });

  it.each([
    ["a negative count", { processed: -1, total: 10 }],
    ["a fractional count", { processed: 1.5, total: 10 }],
    ["a non-finite total", { processed: 1, total: Number.POSITIVE_INFINITY }],
    ["a NaN total", { processed: 1, total: Number.NaN }],
    ["a stringified count", { processed: "412", total: "1299" }],
  ])("degrades to indeterminate on %s", (_, counts) => {
    expect(
      parseMaintenanceProgress({ active: true, phase: "rebuild", ...counts })
    ).toEqual({ active: true, phase: "rebuild" });
  });

  it("keeps a payload from a NEWER main process that carries unknown fields", () => {
    expect(
      parseMaintenanceProgress({
        active: true,
        phase: "rebuild",
        processed: 7,
        total: 9,
        someFuturePhaseDetail: { nested: true },
      })
    ).toEqual({ active: true, phase: "rebuild", processed: 7, total: 9 });
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "rebuild"],
    ["an object missing active", { phase: "rebuild" }],
  ])("returns null for %s", (_, payload) => {
    expect(parseMaintenanceProgress(payload)).toBeNull();
  });

  describe("phase ownership of the counts (davetho review)", () => {
    it("drops both counts when a phase with no progress channel carries them", () => {
      const parsed = parseMaintenanceProgress({
        active: true,
        phase: "artifact-links",
        processed: 1,
        total: 10,
      });

      expect(parsed).toEqual({ active: true, phase: "artifact-links" });
      expect(parsed).not.toHaveProperty("processed");
      expect(parsed).not.toHaveProperty("total");
    });

    it("drops counts that ride an INACTIVE payload", () => {
      expect(
        parseMaintenanceProgress({
          active: false,
          phase: "rebuild",
          processed: 5,
          total: 10,
        })
      ).toEqual({ active: false, phase: null });
    });
  });

  describe("phase-vocabulary version skew (davetho review)", () => {
    it("preserves active:true for a phase this build has never heard of", () => {
      expect(
        parseMaintenanceProgress({ active: true, phase: "defragmenting" })
      ).toEqual({ active: true, phase: null });
    });

    it("degrades an unknown phase's counts too, without reporting it finished", () => {
      const parsed = parseMaintenanceProgress({
        active: true,
        phase: "defragmenting",
        processed: 3,
        total: 12,
      });

      expect(parsed).toEqual({ active: true, phase: null });
      expect(parsed?.active).toBe(true);
    });

    it("still reports an unknown phase as finished once the producer says so", () => {
      expect(
        parseMaintenanceProgress({ active: false, phase: "defragmenting" })
      ).toEqual({ active: false, phase: null });
    });
  });
});
