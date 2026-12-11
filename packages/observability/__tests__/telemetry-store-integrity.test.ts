import { describe, expect, it } from "vitest";
import { buildDesktopTelemetryPayload } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import {
  StorageExhaustionReason,
  StoreIntegrityCheckName,
  StoreIntegrityIssueCategory,
} from "../telemetry/store-integrity";
import { TelemetryCategory } from "../telemetry/telemetry-category";

function eventWith(storeIntegrity: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.StoreIntegrityFailureDetected,
    severity: "error",
    timestamp: "2026-06-25T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { storeIntegrity },
  };
}

describe("storeIntegrity diagnostics wire schema (FEA-1999)", () => {
  it("accepts the mirrored repository-default authority integrity signal", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 0,
        checksRun: [StoreIntegrityCheckName.RepositoryDefaultAuthority],
        issueCount: 2,
        issues: [
          {
            check: StoreIntegrityCheckName.RepositoryDefaultAuthority,
            category:
              StoreIntegrityIssueCategory.MalformedRepositoryDefaultAuthority,
            object: "repository_default_authorities",
            objectType: "table",
          },
          {
            check: StoreIntegrityCheckName.RepositoryDefaultAuthority,
            category:
              StoreIntegrityIssueCategory.RepositoryDefaultAuthorityWriteFailure,
            object: "repository_default_authorities",
            objectType: "table",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
  });

  it("accepts the mirrored ISS-6337 disk-full signal, reason in the object slot", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 3,
        checksRun: [StoreIntegrityCheckName.StorageExhaustion],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.StorageExhaustion,
            category: StoreIntegrityIssueCategory.StorageExhausted,
            object: "sqlite_full",
            objectType: "unknown",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
  });

  it("preserves the Desktop cloud-overlay write failure at the wire boundary", () => {
    const payload = buildDesktopTelemetryPayload(
      eventWith({
        healthy: false,
        durationMs: 0,
        checksRun: [StoreIntegrityCheckName.CloudGithubOverlay],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.CloudGithubOverlay,
            category:
              StoreIntegrityIssueCategory.CloudGithubOverlayWriteFailure,
            object: "cloud_github_branch_overlays",
            objectType: "table",
          },
        ],
        truncated: false,
      })
    );

    expect(payload.category).toBe(
      TelemetryCategory.StoreIntegrityFailureDetected
    );
    expect(payload.diagnostics).toMatchObject({
      storeIntegrity: {
        checksRun: [StoreIntegrityCheckName.CloudGithubOverlay],
        issues: [
          {
            check: StoreIntegrityCheckName.CloudGithubOverlay,
            category:
              StoreIntegrityIssueCategory.CloudGithubOverlayWriteFailure,
          },
        ],
      },
    });
  });

  it("survives validation with the failing check name and affected object", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 12,
        checksRun: ["quick_check", "index_presence"],
        issueCount: 1,
        issues: [
          {
            check: "quick_check",
            category: "missing_index_entry",
            object: "idx_events_session_id",
            objectType: "index",
          },
        ],
        truncated: false,
      })
    );
    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.issues[0]?.object).toBe("idx_events_session_id");
    expect(integrity?.issues[0]?.category).toBe("missing_index_entry");
  });

  it("a healthy result validates and reaches the backend", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: true,
        durationMs: 3,
        checksRun: ["quick_check", "index_presence"],
        issueCount: 0,
        issues: [],
        truncated: false,
      })
    );
    expect(parsed.success).toBe(true);
  });

  it("strips unexpected keys inside an issue (e.g. a leaked raw message)", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 1,
        checksRun: ["quick_check"],
        issueCount: 1,
        issues: [
          {
            check: "quick_check",
            category: "other",
            rawMessage:
              "row 5 missing from index idx_x with value secret@x.com",
          },
        ],
        truncated: false,
      })
    );
    expect(parsed.success).toBe(true);
    const issue = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity?.issues[0]
      : undefined;
    expect(issue).toBeDefined();
    expect("rawMessage" in (issue ?? {})).toBe(false);
  });

  it("rejects an unknown issue category and an over-long object", () => {
    expect(
      desktopTelemetryEventSchema.safeParse(
        eventWith({
          healthy: false,
          durationMs: 1,
          checksRun: ["quick_check"],
          issueCount: 1,
          issues: [{ check: "quick_check", category: "totally_made_up" }],
          truncated: false,
        })
      ).success
    ).toBe(false);

    expect(
      desktopTelemetryEventSchema.safeParse(
        eventWith({
          healthy: false,
          durationMs: 1,
          checksRun: ["quick_check"],
          issueCount: 1,
          issues: [
            {
              check: "quick_check",
              category: "other",
              object: "x".repeat(200),
            },
          ],
          truncated: false,
        })
      ).success
    ).toBe(false);
  });

  it("a WAL-frame-probe failure survives the wire schema (ISS-4818)", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 4,
        checksRun: [
          StoreIntegrityCheckName.QuickCheck,
          StoreIntegrityCheckName.IndexPresence,
          StoreIntegrityCheckName.WalFrameProbe,
        ],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.WalFrameProbe,
            category: StoreIntegrityIssueCategory.WalProbeFailure,
            object: "malformed_row",
            objectType: "unknown",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toContain(
      StoreIntegrityCheckName.WalFrameProbe
    );
    expect(integrity?.issues[0]?.category).toBe(
      StoreIntegrityIssueCategory.WalProbeFailure
    );
    expect(integrity?.issues[0]?.object).toBe("malformed_row");
  });

  it("a foreign-key integrity finding survives the wire schema (ISS-5102)", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 6,
        checksRun: [
          StoreIntegrityCheckName.QuickCheck,
          StoreIntegrityCheckName.IndexPresence,
          StoreIntegrityCheckName.ForeignKeyCheck,
        ],
        issueCount: 2,
        issues: [
          {
            check: StoreIntegrityCheckName.ForeignKeyCheck,
            category: StoreIntegrityIssueCategory.ForeignKeyViolation,
            object: "agent_component_invocations",
            objectType: "table",
          },
          {
            check: StoreIntegrityCheckName.ForeignKeyCheck,
            category: StoreIntegrityIssueCategory.OrphanedRow,
            object: "events",
            objectType: "table",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toContain(
      StoreIntegrityCheckName.ForeignKeyCheck
    );
    expect(integrity?.issues.map((issue) => issue.category)).toEqual([
      StoreIntegrityIssueCategory.ForeignKeyViolation,
      StoreIntegrityIssueCategory.OrphanedRow,
    ]);
  });

  it("an impossible token total survives the wire schema (ISS-5342)", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 6,
        checksRun: [
          StoreIntegrityCheckName.QuickCheck,
          StoreIntegrityCheckName.IndexPresence,
          StoreIntegrityCheckName.TokenParity,
        ],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.TokenParity,
            category: StoreIntegrityIssueCategory.TokenTotalOutOfRange,
            object: "usage_input_tokens",
            objectType: "unknown",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toContain(StoreIntegrityCheckName.TokenParity);
    expect(integrity?.issues[0]?.category).toBe(
      StoreIntegrityIssueCategory.TokenTotalOutOfRange
    );
    expect(integrity?.issues[0]?.object).toBe("usage_input_tokens");
  });

  it("an unreadable invocation-outbox timestamp survives the wire schema (ISS-6209)", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 7,
        checksRun: [
          StoreIntegrityCheckName.QuickCheck,
          StoreIntegrityCheckName.IndexPresence,
          StoreIntegrityCheckName.InvocationSyncOutbox,
        ],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.InvocationSyncOutbox,
            category:
              StoreIntegrityIssueCategory.UnreadableInvocationSyncOutboxTimestamp,
            object: "agent_component_invocation_sync_outbox",
            objectType: "table",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toContain(
      StoreIntegrityCheckName.InvocationSyncOutbox
    );
    expect(integrity?.issues[0]?.category).toBe(
      StoreIntegrityIssueCategory.UnreadableInvocationSyncOutboxTimestamp
    );
    expect(integrity?.issues[0]?.object).toBe(
      "agent_component_invocation_sync_outbox"
    );
  });

  it("an abandoned invocation-outbox part survives the wire schema (ISS-5855)", () => {
    const desktopEmittedCategory = "abandoned_invocation_sync_outbox_part";
    expect(StoreIntegrityIssueCategory.AbandonedInvocationSyncOutboxPart).toBe(
      desktopEmittedCategory
    );

    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 9,
        checksRun: [StoreIntegrityCheckName.InvocationSyncOutbox],
        issueCount: 2,
        issues: [
          {
            check: StoreIntegrityCheckName.InvocationSyncOutbox,
            category:
              StoreIntegrityIssueCategory.UnreadableInvocationSyncOutboxTimestamp,
            object: "agent_component_invocation_sync_outbox",
            objectType: "table",
          },
          {
            check: StoreIntegrityCheckName.InvocationSyncOutbox,
            category: desktopEmittedCategory,
            object: "agent_component_invocation_sync_outbox",
            objectType: "table",
          },
        ],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.issues.map((issue) => issue.category)).toEqual([
      StoreIntegrityIssueCategory.UnreadableInvocationSyncOutboxTimestamp,
      desktopEmittedCategory,
    ]);
  });

  it("caps checksRun at the enum's cardinality, and no producer can overrun it (ISS-5444 / ISS-7488)", () => {
    const everyCheck = Object.values(StoreIntegrityCheckName);
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: true,
        durationMs: 9,
        checksRun: everyCheck,
        issueCount: 0,
        issues: [],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toEqual(everyCheck);

    const worstCase = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: true,
        durationMs: 9,
        checksRun: [
          ...everyCheck,
          StoreIntegrityCheckName.QuickCheck,
          "probe_from_a_newer_build",
          "another_probe_from_a_newer_build",
        ],
        issueCount: 0,
        issues: [],
        truncated: false,
      })
    );

    expect(worstCase.success).toBe(true);
    const worstCaseChecks = worstCase.success
      ? worstCase.data.diagnostics?.storeIntegrity?.checksRun
      : undefined;
    expect(worstCaseChecks).toEqual(everyCheck);
    expect(worstCaseChecks?.length).toBe(
      Object.values(StoreIntegrityCheckName).length
    );
  });

  it("folds a check name this build does not know, keeping the probe result", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({
        healthy: false,
        durationMs: 1,
        checksRun: ["wal_frame_probe_v2"],
        issueCount: 0,
        issues: [],
        truncated: false,
      })
    );

    expect(parsed.success).toBe(true);
    const integrity = parsed.success
      ? parsed.data.diagnostics?.storeIntegrity
      : undefined;
    expect(integrity?.checksRun).toEqual([StoreIntegrityCheckName.Unknown]);
    expect(integrity?.healthy).toBe(false);
    expect(integrity?.durationMs).toBe(1);
  });

  describe("storage_exhausted holds its own closed vocabulary", () => {
    function storageEvent(object: string | undefined) {
      return eventWith({
        healthy: false,
        durationMs: 3,
        checksRun: [StoreIntegrityCheckName.StorageExhaustion],
        issueCount: 1,
        issues: [
          {
            check: StoreIntegrityCheckName.StorageExhaustion,
            category: StoreIntegrityIssueCategory.StorageExhausted,
            ...(object === undefined ? {} : { object, objectType: "unknown" }),
          },
        ],
        truncated: false,
      });
    }

    it.each(Object.values(StorageExhaustionReason))(
      "accepts the bounded reason %s",
      (reason) => {
        expect(
          desktopTelemetryEventSchema.safeParse(storageEvent(reason)).success
        ).toBe(true);
      }
    );

    it("accepts the issue with no object at all", () => {
      expect(
        desktopTelemetryEventSchema.safeParse(storageEvent(undefined)).success
      ).toBe(true);
    });

    it.each([
      ["a filesystem path", "/Users/alice/Library/agent-dashboard.sqlite"],
      ["a home-relative path", "~/Library/Application Support/store-wal"],
      ["a Windows path", "C:\\Users\\alice\\store.sqlite"],
      ["an unknown future reason", "sqlite_full_but_worse"],
      ["a raw driver message", "SQLITE_FULL: database or disk is full"],
      ["an empty string", ""],
    ])("rejects %s in the object slot", (_label, object) => {
      expect(
        desktopTelemetryEventSchema.safeParse(storageEvent(object)).success
      ).toBe(false);
    });

    it("leaves OTHER categories' object slot alone", () => {
      expect(
        desktopTelemetryEventSchema.safeParse(
          eventWith({
            healthy: false,
            durationMs: 3,
            checksRun: [StoreIntegrityCheckName.IndexPresence],
            issueCount: 1,
            issues: [
              {
                check: StoreIntegrityCheckName.IndexPresence,
                category: StoreIntegrityIssueCategory.MissingIndex,
                object: "sessions_status_idx",
                objectType: "index",
              },
            ],
            truncated: false,
          })
        ).success
      ).toBe(true);
    });
  });
});
