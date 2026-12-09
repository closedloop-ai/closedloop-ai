import { describe, expect, it } from "vitest";
import {
  DesktopShutdownTrigger,
  SupportUploadReason,
} from "../telemetry/desktop-lifecycle-triggers";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

function eventWith(category: string, diagnostics: unknown) {
  return {
    schemaVersion: "1",
    category,
    severity: "error",
    timestamp: "2026-08-19T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics,
  };
}

describe("tolerant desktop telemetry enums (ISS-7296)", () => {
  it("a missing support-upload token survives ingest as itself, not as `unknown`", () => {
    const desktopEmittedReason = "missing_token";
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(TelemetryCategory.DesktopSupportUpload, {
        supportUpload: { outcome: "failed", reason: desktopEmittedReason },
      })
    );

    expect(parsed.success).toBe(true);
    const reason = parsed.success
      ? parsed.data.diagnostics?.supportUpload?.reason
      : undefined;
    expect(reason).toBe(desktopEmittedReason);
    expect(SupportUploadReason.MissingToken).toBe(desktopEmittedReason);
  });

  it("a failed update install survives ingest as its own shutdown trigger", () => {
    const desktopEmittedTrigger = "update-install-failed";
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(TelemetryCategory.DesktopShutdownFailed, {
        desktopShutdown: { trigger: desktopEmittedTrigger },
      })
    );

    expect(parsed.success).toBe(true);
    const trigger = parsed.success
      ? parsed.data.diagnostics?.desktopShutdown?.trigger
      : undefined;
    expect(trigger).toBe(desktopEmittedTrigger);
    expect(DesktopShutdownTrigger.UpdateInstallFailed).toBe(
      desktopEmittedTrigger
    );
  });
});
