import { describe, expect, it } from "vitest";
import { AppTelemetrySchema } from "../app";
import {
  AppBootFailureKind,
  AppBootFailureOutcome,
} from "../app-boot-failure-kind";
import { TelemetryAttribute } from "../src/attributes";

describe("AppBootFailureOutcome member set (ISS-9259)", () => {
  it("is exactly the two outcomes monitor 319264706's exclusion names", () => {
    expect(Object.values(AppBootFailureOutcome)).toEqual([
      "failed",
      "recovered",
    ]);
  });

  it("keeps the outcome out of the kind, which stays the four ISS-8907 causes", () => {
    expect(Object.values(AppBootFailureKind)).toEqual([
      "migration_refusal",
      "module_resolution",
      "store_open_timeout",
      "unknown",
    ]);
  });
});

describe("AppTelemetrySchema boot-failure outcome (ISS-9259)", () => {
  it("carries a recovered store-open timeout and a failed one as distinct records", () => {
    const recovered = AppTelemetrySchema.parse({
      [TelemetryAttribute.AppBootFailureKind]:
        AppBootFailureKind.StoreOpenTimeout,
      [TelemetryAttribute.AppBootFailureOutcome]:
        AppBootFailureOutcome.Recovered,
    });
    const failed = AppTelemetrySchema.parse({
      [TelemetryAttribute.AppBootFailureKind]:
        AppBootFailureKind.StoreOpenTimeout,
      [TelemetryAttribute.AppBootFailureOutcome]: AppBootFailureOutcome.Failed,
    });

    expect(recovered[TelemetryAttribute.AppBootFailureOutcome]).toBe(
      "recovered"
    );
    expect(failed[TelemetryAttribute.AppBootFailureOutcome]).toBe("failed");
    expect(recovered[TelemetryAttribute.AppBootFailureKind]).toBe(
      failed[TelemetryAttribute.AppBootFailureKind]
    );
  });

  it("rejects an outcome outside the closed pair, and the rejection costs the whole record", () => {
    const parsed = AppTelemetrySchema.safeParse({
      [TelemetryAttribute.AppBootFailureKind]:
        AppBootFailureKind.StoreOpenTimeout,
      [TelemetryAttribute.AppBootFailureOutcome]: "retried",
    });

    expect(parsed.success).toBe(false);
    expect(parsed.data).toBeUndefined();
  });

  it("stays omitted rather than defaulted when an older producer sends no outcome", () => {
    const parsed = AppTelemetrySchema.parse({
      [TelemetryAttribute.AppBootFailureKind]:
        AppBootFailureKind.StoreOpenTimeout,
    });

    expect(TelemetryAttribute.AppBootFailureOutcome in parsed).toBe(false);
  });
});
