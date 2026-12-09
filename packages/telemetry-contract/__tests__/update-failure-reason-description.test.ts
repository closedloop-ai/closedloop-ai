import { describe, expect, it } from "vitest";
import { UpdateEvent } from "../app";
import { CompatibilityAttributeProducerMapping } from "../src/attribute-producer-mapping";
import { TelemetryAttribute } from "../src/attributes";

const FAILURE_REASON_PRODUCING_EVENTS = [
  UpdateEvent.CheckFailed,
  UpdateEvent.DownloadFailed,
  UpdateEvent.InstallBlocked,
  UpdateEvent.RestartFailed,
] as const;

const PERMISSION_PRODUCING_EVENTS = [
  UpdateEvent.CheckFailed,
  UpdateEvent.DownloadFailed,
  UpdateEvent.InstallBlocked,
] as const;

const PERMISSION_OVERLOAD_SEGMENT = /`permission` is overloaded[\s\S]*$/;

describe("update.failure_reason producer description", () => {
  const { reason } =
    CompatibilityAttributeProducerMapping[
      TelemetryAttribute.UpdateFailureReason
    ];

  it("names every event that carries the attribute", () => {
    for (const event of FAILURE_REASON_PRODUCING_EVENTS) {
      expect(
        reason,
        `description must name \`${event}\` as carrying update.failure_reason`
      ).toContain(event);
    }
  });

  it("names every permission-producing event in the overload sentence", () => {
    const segment = reason.match(PERMISSION_OVERLOAD_SEGMENT)?.[0];
    expect(
      segment,
      "description must explain the `permission` overload"
    ).toBeDefined();
    for (const event of PERMISSION_PRODUCING_EVENTS) {
      expect(
        segment,
        `permission overload must name \`${event}\` — it shares one classifier with the other transient arm`
      ).toContain(event);
    }
  });
});
