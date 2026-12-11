import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { decisionTableVerificationDiagnosticsSchema } from "../telemetry/decision-table-verification";
import {
  DesktopShutdownTrigger,
  DesktopUpdateTrigger,
  desktopUpdateDiagnosticsSchema,
} from "../telemetry/desktop-lifecycle-triggers";
import {
  OutboundNetworkDecision,
  OutboundNetworkDecisionReason,
  OutboundNetworkDestinationClass,
  OutboundNetworkSurface,
  outboundNetworkDiagnosticsSchema,
} from "../telemetry/outbound-network";
import { desktopTelemetryDiagnosticsSchema } from "../telemetry/schema";
import {
  missingDecisionTableVerification,
  reportedDecisionTableVerification,
} from "./decision-table-verification-fixtures";

describe("desktopTelemetryDiagnosticsSchema", () => {
  it("requires each targeted schema shape to cover its Desktop producer keys", () => {
    const keysCovered = {
      outboundNetwork: outboundNetworkDiagnosticsSchema.shape,
      desktopUpdate: desktopUpdateDiagnosticsSchema.shape,
      decisionTableVerificationReported:
        decisionTableVerificationDiagnosticsSchema.options[0].shape,
      decisionTableVerificationReportedDriftKindCounts:
        decisionTableVerificationDiagnosticsSchema.options[0].shape
          .driftKindCounts.shape,
      decisionTableVerificationMissing:
        decisionTableVerificationDiagnosticsSchema.options[1].shape,
    } satisfies {
      outboundNetwork: Record<OutboundNetworkDiagnosticsKey, z.ZodTypeAny>;
      desktopUpdate: Record<DesktopUpdateDiagnosticsKey, z.ZodTypeAny>;
      decisionTableVerificationReported: Record<
        DecisionTableVerificationRecordDiagnosticsKey,
        z.ZodTypeAny
      >;
      decisionTableVerificationReportedDriftKindCounts: Record<
        DecisionTableVerificationDriftKindCountsKey,
        z.ZodTypeAny
      >;
      decisionTableVerificationMissing: Record<
        DecisionTableVerificationMissingDiagnosticsKey,
        z.ZodTypeAny
      >;
    };

    expect(Object.keys(keysCovered)).toHaveLength(5);
  });

  it("accepts an empty diagnostics object (all fields optional)", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("accepts diagnostics with logTail and exitCode", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      logTail: "some log output",
      exitCode: 0,
    });
    expect(result.success).toBe(true);
  });

  it("accepts diagnostics with tokenUsage", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      tokenUsage: { inputTokens: 100, outputTokens: 50 },
    });
    expect(result.success).toBe(true);
  });

  it("rejects tokenUsage missing inputTokens", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      tokenUsage: { outputTokens: 50 },
    });
    expect(result.success).toBe(false);
  });

  it("rejects tokenUsage missing outputTokens", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      tokenUsage: { inputTokens: 100 },
    });
    expect(result.success).toBe(false);
  });

  it("accepts EXECUTE plan source diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      planSource: {
        source: "imported-plan-compat",
        rawPlanPayload: true,
        rawPlanAligned: false,
        localPlanJsonPresent: false,
        localPlanJsonAligned: false,
        importedPlanFileStaged: true,
        closedLoopPlanFileSet: true,
        planArtifactContentLength: 10_455,
        rawPlanContentLength: 23_906,
        planArtifactContentHash: "abc123def456",
        rawPlanContentHash: "fed654cba321",
      },
    });
    expect(result.success).toBe(true);
  });

  it("accepts reported decision-table verification diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      decisionTableVerification: reportedDecisionTableVerification,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.decisionTableVerification?.telemetryStatus).toBe(
        "reported"
      );
      if (
        result.data.decisionTableVerification?.telemetryStatus === "reported"
      ) {
        expect(result.data.decisionTableVerification.finalStatus).toBe(
          "aligned"
        );
        expect(result.data.decisionTableVerification.decisionTablePath).toBe(
          ".closedloop-ai/decision-tables/pln-302.md"
        );
        expect(
          result.data.decisionTableVerification.driftKindCounts.codeDrift
        ).toBe(2);
        expect(result.data.decisionTableVerification.fixesAttempted).toBe(3);
        expect(result.data.decisionTableVerification.phaseDurationMs).toBe(
          58_921
        );
      }
    }
  });

  it("accepts missing decision-table verification diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      decisionTableVerification: missingDecisionTableVerification,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.decisionTableVerification?.telemetryStatus).toBe(
        "missing"
      );
      if (
        result.data.decisionTableVerification?.telemetryStatus === "missing"
      ) {
        expect(result.data.decisionTableVerification.missingReason).toBe(
          "no_current_run_records"
        );
        expect(result.data.decisionTableVerification.filePresent).toBe(true);
        expect(result.data.decisionTableVerification.linesRead).toBe(0);
        expect(result.data.decisionTableVerification.invalidLines).toBe(0);
        expect(result.data.decisionTableVerification.readError).toBe(
          "permission denied"
        );
      }
    }
  });

  it("accepts outbound network decision diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      outboundNetwork: {
        surface: OutboundNetworkSurface.LoopAttachmentDownload,
        decision: OutboundNetworkDecision.Denied,
        reason: OutboundNetworkDecisionReason.AttachmentHostNotAllowed,
        destinationClass: OutboundNetworkDestinationClass.External,
        protocol: "https:",
        hostname: "attacker.example.com",
        port: "443",
        statusCode: 403,
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.outboundNetwork?.statusCode).toBe(403);
    }
  });

  it("accepts bounded desktop update diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      desktopUpdate: {
        trigger: "renderer-apply-update",
        status: "downloaded",
        version: "0.14.29",
        percent: 100,
        downloaded: true,
        readyToInstall: true,
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.desktopUpdate?.percent).toBe(100);
    }
  });

  it("accepts bounded desktop shutdown diagnostics", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      desktopShutdown: {
        trigger: "shutdown-sequence",
        result: "timed_out",
        phase: "server.stop",
        elapsedMs: 5002,
        duringUpdate: true,
        outerHardExit: false,
      },
    });

    expect(result.success).toBe(true);
  });

  it("maps unknown desktop update and shutdown triggers to a safe value", () => {
    const result = desktopTelemetryDiagnosticsSchema.safeParse({
      desktopUpdate: {
        trigger: "future-update-trigger",
        status: "downloaded",
      },
      desktopShutdown: {
        trigger: "future-shutdown-trigger",
        result: "failed",
      },
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.desktopUpdate?.trigger).toBe(
        DesktopUpdateTrigger.Unknown
      );
      expect(result.data.desktopShutdown?.trigger).toBe(
        DesktopShutdownTrigger.Unknown
      );
    }
  });

  it("accepts install-blocked-read-only-volume and gateway-apply-update triggers as known values", () => {
    for (const trigger of [
      "install-blocked-read-only-volume",
      "gateway-apply-update",
    ]) {
      const result = desktopTelemetryDiagnosticsSchema.safeParse({
        desktopUpdate: { trigger, status: "error" },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.desktopUpdate?.trigger).toBe(trigger);
      }
    }
  });
});

type OutboundNetworkDiagnosticsKey =
  | "surface"
  | "decision"
  | "reason"
  | "destinationClass"
  | "protocol"
  | "hostname"
  | "port"
  | "statusCode";

type DesktopUpdateDiagnosticsKey =
  | "trigger"
  | "status"
  | "version"
  | "percent"
  | "error"
  | "downloaded"
  | "readyToInstall";

type DecisionTableVerificationRecordDiagnosticsKey =
  | "telemetryStatus"
  | "telemetryFilePath"
  | "lineNumber"
  | "timestamp"
  | "workdir"
  | "decisionTablePath"
  | "finalStatus"
  | "iterations"
  | "driftKindCounts"
  | "fixesAttempted"
  | "parseFailures"
  | "verifierInvocations"
  | "phaseDurationMs";

type DecisionTableVerificationDriftKindCountsKey =
  | "codeDrift"
  | "testDrift"
  | "planAmbiguity";

type DecisionTableVerificationMissingDiagnosticsKey =
  | "telemetryStatus"
  | "telemetryFilePath"
  | "filePresent"
  | "linesRead"
  | "invalidLines"
  | "missingReason"
  | "sinceIso"
  | "readError";
