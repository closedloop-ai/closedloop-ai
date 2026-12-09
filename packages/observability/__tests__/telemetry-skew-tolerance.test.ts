import { describe, expect, it } from "vitest";
import { CollectorRecordsDroppedReason } from "../telemetry/collector-records-dropped-reason";
import { DesktopUpdateTrigger } from "../telemetry/desktop-lifecycle-triggers";
import {
  DESKTOP_DIAGNOSTICS_SKEW_POSTURE,
  DiagnosticsSkewPosture,
} from "../telemetry/diagnostics-skew-posture";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import {
  desktopTelemetryEventSchema,
  TokenCostPricingMissSurface,
} from "../telemetry/schema";
import {
  STORE_INTEGRITY_CHECK_NAMES,
  StoreIntegrityCheckName,
} from "../telemetry/store-integrity";
import { TelemetryCategory } from "../telemetry/telemetry-category";
import { DESKTOP_TELEMETRY_TRUNCATION_MARKER } from "../telemetry/tolerant-desktop-value";

const ERROR_MAX_CHARS = 512;

const SIBLING_EXIT_CODE = 137;

function eventWith(category: string, diagnostics: Record<string, unknown>) {
  return {
    schemaVersion: "1",
    category,
    severity: "error",
    timestamp: "2026-09-14T00:00:00.000Z",
    trace: {
      commandId: "cmd-7488",
      operationId: "op-7488",
      computeTargetId: "target-7488",
    },
    diagnostics: { exitCode: SIBLING_EXIT_CODE, ...diagnostics },
  };
}

function parseDiagnostics(
  category: string,
  diagnostics: Record<string, unknown>
) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(category, diagnostics)
  );
  if (!parsed.success) {
    throw new Error(
      `event refused by desktopTelemetryEventSchema: ${JSON.stringify(parsed.error.issues)}`
    );
  }
  return parsed.data.diagnostics;
}

describe("tokenCostPricingMiss.surface (ISS-7488)", () => {
  it("keeps a surface this build knows as itself", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.TokenCostPricingMiss,
      {
        tokenCostPricingMiss: {
          model: "gpt-5.6-sol",
          reason: "no_match",
          surface: "component_invocation",
        },
      }
    );

    expect(diagnostics?.tokenCostPricingMiss?.surface).toBe(
      TokenCostPricingMissSurface.ComponentInvocation
    );
  });

  it("folds a newer desktop's surface and keeps the rest of the event", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.TokenCostPricingMiss,
      {
        tokenCostPricingMiss: {
          model: "gpt-5.6-sol",
          reason: "no_match",
          surface: "a_costing_surface_this_build_has_never_heard_of",
          sessionId: "sess-7488",
        },
      }
    );

    expect(diagnostics?.tokenCostPricingMiss?.surface).toBe(
      TokenCostPricingMissSurface.Unknown
    );
    expect(diagnostics?.tokenCostPricingMiss?.model).toBe("gpt-5.6-sol");
    expect(diagnostics?.tokenCostPricingMiss?.sessionId).toBe("sess-7488");
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });
});

describe("collectorRecordsDropped.reason (ISS-7488)", () => {
  it("keeps a reason this build knows as itself", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.CollectorRecordsDropped,
      {
        collectorRecordsDropped: {
          reason: "session_response_budget",
          count: 4,
        },
      }
    );

    expect(diagnostics?.collectorRecordsDropped?.reason).toBe(
      CollectorRecordsDroppedReason.SessionResponseBudget
    );
  });

  it("folds a newer desktop's reason and keeps the count", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.CollectorRecordsDropped,
      {
        collectorRecordsDropped: {
          reason: "a_drop_path_this_build_has_never_heard_of",
          count: 4,
        },
      }
    );

    expect(diagnostics?.collectorRecordsDropped?.reason).toBe(
      CollectorRecordsDroppedReason.Unknown
    );
    expect(diagnostics?.collectorRecordsDropped?.count).toBe(4);
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });
});

describe("storeIntegrity.checksRun (ISS-7488)", () => {
  function storeIntegrityWith(checksRun: string[]) {
    return {
      storeIntegrity: {
        healthy: false,
        durationMs: 12,
        checksRun,
        issueCount: 1,
        issues: [{ check: "quick_check", category: "constraint" }],
        truncated: false,
      },
    };
  }

  it("keeps the check names this build knows as themselves", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      storeIntegrityWith(["quick_check", "wal_frame_probe"])
    );

    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      StoreIntegrityCheckName.QuickCheck,
      StoreIntegrityCheckName.WalFrameProbe,
    ]);
  });

  it("folds a newer desktop's check names and keeps the issues it found", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      storeIntegrityWith([
        "quick_check",
        "a_probe_this_build_has_never_heard_of",
      ])
    );

    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      StoreIntegrityCheckName.QuickCheck,
      StoreIntegrityCheckName.Unknown,
    ]);
    expect(diagnostics?.storeIntegrity?.issues).toHaveLength(1);
    expect(diagnostics?.storeIntegrity?.healthy).toBe(false);
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });

  it("stays inside the derived cap when a newer desktop runs extra checks", () => {
    const everyKnownName = STORE_INTEGRITY_CHECK_NAMES.filter(
      (name) => name !== StoreIntegrityCheckName.Unknown
    );
    const newerProbeNames = ["probe_a", "probe_b", "probe_c", "probe_d"];

    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      storeIntegrityWith([...everyKnownName, ...newerProbeNames])
    );

    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      ...everyKnownName,
      StoreIntegrityCheckName.Unknown,
    ]);
  });

  it("keeps one entry when a newer probe re-runs a check it already ran", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      storeIntegrityWith([
        StoreIntegrityCheckName.QuickCheck,
        StoreIntegrityCheckName.IndexPresence,
        StoreIntegrityCheckName.QuickCheck,
      ])
    );

    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      StoreIntegrityCheckName.QuickCheck,
      StoreIntegrityCheckName.IndexPresence,
    ]);
  });

  it("stays inside the derived cap when a newer probe repeats AND adds a check", () => {
    const everyKnownName = STORE_INTEGRITY_CHECK_NAMES.filter(
      (name) => name !== StoreIntegrityCheckName.Unknown
    );

    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      storeIntegrityWith([
        ...everyKnownName,
        StoreIntegrityCheckName.QuickCheck,
        "a_probe_from_a_newer_build",
      ])
    );

    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      ...everyKnownName,
      StoreIntegrityCheckName.Unknown,
    ]);
    expect(diagnostics?.storeIntegrity?.issues).toHaveLength(1);
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });

  it("still refuses a structurally wrong check name", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(
        TelemetryCategory.StoreIntegrityFailureDetected,
        storeIntegrityWith([7] as unknown as string[])
      )
    );

    expect(parsed.success).toBe(false);
  });
});

describe("desktopUpdate.error (ISS-7488)", () => {
  it("leaves an error that fits exactly as it is, with no marker", () => {
    const error = "Error: ENOENT, open '/Applications/Closedloop.app'";
    const diagnostics = parseDiagnostics(
      TelemetryCategory.ElectronUpdateFailed,
      {
        desktopUpdate: { trigger: "updater-error", error, version: "1.2.3" },
      }
    );

    expect(diagnostics?.desktopUpdate?.error).toBe(error);
  });

  it("clamps an over-long error to its head and keeps the event", () => {
    const head = "Error: update install failed: ";
    const error = head + "x".repeat(4000);

    const diagnostics = parseDiagnostics(
      TelemetryCategory.ElectronUpdateFailed,
      {
        desktopUpdate: { trigger: "updater-error", error, version: "1.2.3" },
      }
    );

    const clamped = diagnostics?.desktopUpdate?.error;
    expect(clamped).toBeDefined();
    expect(clamped?.length).toBe(ERROR_MAX_CHARS);
    expect(clamped?.startsWith(head)).toBe(true);
    expect(clamped?.endsWith(DESKTOP_TELEMETRY_TRUNCATION_MARKER)).toBe(true);
    expect(diagnostics?.desktopUpdate?.trigger).toBe(
      DesktopUpdateTrigger.UpdaterError
    );
    expect(diagnostics?.desktopUpdate?.version).toBe("1.2.3");
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });

  it("clamps the shutdown sibling the same way", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.DesktopShutdownFailed,
      {
        desktopShutdown: {
          trigger: "shutdown-sequence",
          error: "y".repeat(4000),
          elapsedMs: 900,
        },
      }
    );

    expect(diagnostics?.desktopShutdown?.error?.length).toBe(ERROR_MAX_CHARS);
    expect(diagnostics?.desktopShutdown?.elapsedMs).toBe(900);
  });
});

describe("the clamped lifecycle errors reach the server sanitizer (ISS-7488)", () => {
  function sanitizedDiagnostics(
    category: string,
    diagnostics: Record<string, unknown>
  ) {
    return sanitizeDesktopTelemetryDiagnostics(
      parseDiagnostics(category, diagnostics)
    );
  }

  it("drops a credential line out of a clamped update error", () => {
    const diagnosis = "Update failed: could not stage the download";
    const error = `${diagnosis}\nAuthorization: Bearer sk_live_abcdefghijklmnopqrstuvwxyz\n${"x".repeat(4000)}`;

    const sanitized = sanitizedDiagnostics(
      TelemetryCategory.ElectronUpdateFailed,
      { desktopUpdate: { trigger: "updater-error", error } }
    );

    const scrubbed = sanitized?.desktopUpdate?.error;
    expect(scrubbed).toContain(diagnosis);
    expect(scrubbed).not.toContain("sk_live_abcdefghijklmnopqrstuvwxyz");
  });

  it("collapses the home-rooted path out of an update error", () => {
    const sanitized = sanitizedDiagnostics(
      TelemetryCategory.ElectronUpdateFailed,
      {
        desktopUpdate: {
          trigger: "updater-error",
          error:
            "Error: EACCES, open '/Users/a.developer/Library/Caches/closedloop/update.zip'",
        },
      }
    );

    const scrubbed = sanitized?.desktopUpdate?.error;
    expect(scrubbed).toContain("~/Library/Caches/closedloop/update.zip");
    expect(scrubbed).not.toContain("a.developer");
    expect(scrubbed).toContain("EACCES");
  });

  it("scrubs the shutdown sibling the same way", () => {
    const sanitized = sanitizedDiagnostics(
      TelemetryCategory.DesktopShutdownFailed,
      {
        desktopShutdown: {
          trigger: "shutdown-sequence",
          error: "Timed out flushing /home/a.developer/.closedloop/store.db",
          elapsedMs: 900,
        },
      }
    );

    const scrubbed = sanitized?.desktopShutdown?.error;
    expect(scrubbed).toContain("~/.closedloop/store.db");
    expect(scrubbed).not.toContain("a.developer");
    expect(sanitized?.desktopShutdown?.elapsedMs).toBe(900);
  });

  it("returns a clean error byte-identical, marking nothing", () => {
    const error = "Error: ENOENT, open 'update.zip'";

    const sanitized = sanitizedDiagnostics(
      TelemetryCategory.ElectronUpdateFailed,
      { desktopUpdate: { trigger: "updater-error", error, version: "1.2.3" } }
    );

    expect(sanitized?.desktopUpdate?.error).toBe(error);
    expect(sanitized?.desktopUpdate?.version).toBe("1.2.3");
    expect(sanitized?.desktopUpdate?.trigger).toBe(
      DesktopUpdateTrigger.UpdaterError
    );
  });
});

describe("one payload carrying every skewed field (ISS-7488)", () => {
  it("arrives whole when all four measured fields are newer than this build", () => {
    const diagnostics = parseDiagnostics(
      TelemetryCategory.StoreIntegrityFailureDetected,
      {
        tokenCostPricingMiss: {
          model: "gpt-5.6-sol",
          reason: "no_match",
          surface: "surface_from_a_newer_build",
        },
        collectorRecordsDropped: {
          reason: "reason_from_a_newer_build",
          count: 9,
        },
        storeIntegrity: {
          healthy: true,
          durationMs: 3,
          checksRun: ["check_from_a_newer_build"],
          issueCount: 0,
          issues: [],
          truncated: false,
        },
        desktopUpdate: { trigger: "updater-error", error: "z".repeat(900) },
      }
    );

    expect(diagnostics?.tokenCostPricingMiss?.surface).toBe(
      TokenCostPricingMissSurface.Unknown
    );
    expect(diagnostics?.collectorRecordsDropped?.reason).toBe(
      CollectorRecordsDroppedReason.Unknown
    );
    expect(diagnostics?.storeIntegrity?.checksRun).toEqual([
      StoreIntegrityCheckName.Unknown,
    ]);
    expect(diagnostics?.desktopUpdate?.error?.length).toBe(ERROR_MAX_CHARS);
    expect(diagnostics?.collectorRecordsDropped?.count).toBe(9);
    expect(diagnostics?.exitCode).toBe(SIBLING_EXIT_CODE);
  });
});

describe("diagnostics skew posture table (ISS-7488)", () => {
  it("names the branches whose bounded vocabularies all fold", () => {
    const folding = Object.entries(DESKTOP_DIAGNOSTICS_SKEW_POSTURE)
      .filter(([, posture]) => posture === DiagnosticsSkewPosture.FoldsUnknown)
      .map(([field]) => field)
      .sort();

    expect(folding).toEqual([
      "collectorRecordsDropped",
      "desktopUpdate",
      "invocationSyncMissingParents",
      "localReadFailed",
      "outboundNetwork",
      "syncLaneGaveUp",
      "syncLaneReArmed",
      "syncLaneStall",
    ]);
  });
});
