import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { SessionEvidenceCoverage } from "@repo/api/src/types/session-evidence-coverage-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPersistedEvent,
  buildSessionDetailRecord,
  installDb,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "./service";
import {
  resetSessionEvidenceEmissionBudget,
  SESSION_EVIDENCE_METADATA_ONLY_EVENT,
} from "./service/session-evidence-coverage";

const warn = vi.fn();

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

vi.mock("@repo/observability/log", () => ({
  log: {
    warn: (event: string, fields: unknown) => warn(event, fields),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function terminallySkippedMain() {
  return {
    fileKey: "main",
    uploadStatus: TranscriptUploadStatus.Skipped,
    computeTargetId: "target-1",
    externalSessionId: "external-session-1",
    uploadedAt: null,
    lastObservedAt: SESSION_STARTED_AT,
    permanentFailureReason: TranscriptSkipReason.TooLarge,
  };
}

function readableSubagent() {
  return {
    fileKey: "subagent:a",
    uploadStatus: TranscriptUploadStatus.Uploaded,
    computeTargetId: "target-1",
    externalSessionId: "external-session-1",
    uploadedAt: SESSION_UPDATED_AT,
    lastObservedAt: SESSION_UPDATED_AT,
    permanentFailureReason: null,
  };
}

const NO_ROLLUP = {
  estimatedCost: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

function installDetail(
  transcriptRows: unknown[],
  recordOverrides: Record<string, unknown> = {}
) {
  installDb({
    sessionDetail: {
      findFirst: vi
        .fn()
        .mockResolvedValue(buildSessionDetailRecord(recordOverrides)),
    },
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue(transcriptRows),
    },
  });
}

function evidenceEmissions() {
  return warn.mock.calls.filter(
    (call) => call[0] === SESSION_EVIDENCE_METADATA_ONLY_EVENT
  );
}

describe("findSessionDetail mixed-evidence logging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSessionEvidenceEmissionBudget();
  });

  afterEach(() => {
    resetSessionEvidenceEmissionBudget();
  });

  it("logs the mixed cohort when it serves metrics with no main archive behind them", async () => {
    installDetail([terminallySkippedMain(), readableSubagent()]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.estimatedCost).toBeGreaterThan(0);
    expect(evidenceEmissions()).toEqual([
      [
        SESSION_EVIDENCE_METADATA_ONLY_EVENT,
        {
          organizationId: "org-1",
          sessionId: "session-1",
          harness: "claude",
          coverage: "metadataOnly",
          transcriptDisposition: "failedPermanent",
          derivedEventCount: 0,
          derivedEventsTruncated: false,
          readableSubagentTranscriptCount: 1,
          hasMetricRollup: true,
          hasSessionSpan: true,
        },
      ],
    ]);
  });

  it("counts a main archive skipped after retries were exhausted", async () => {
    installDetail([
      {
        ...terminallySkippedMain(),
        permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
      },
    ]);

    await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(evidenceEmissions()).toHaveLength(1);
    expect(evidenceEmissions()[0][1]).toMatchObject({
      transcriptDisposition: "failedPermanent",
      readableSubagentTranscriptCount: 0,
      hasMetricRollup: true,
    });
  });

  it("stays silent for a terminal skip whose source can still re-materialize", async () => {
    installDetail([
      {
        ...terminallySkippedMain(),
        permanentFailureReason:
          TranscriptSkipReason.MaterializedSourceUnavailable,
      },
    ]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe("syncing");
    expect(evidenceEmissions()).toEqual([]);
  });

  it("stays silent when the main transcript is readable", async () => {
    installDetail([
      {
        fileKey: "main",
        uploadStatus: TranscriptUploadStatus.Uploaded,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: SESSION_UPDATED_AT,
        lastObservedAt: SESSION_UPDATED_AT,
        permanentFailureReason: null,
      },
    ]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe("synced");
    expect(evidenceEmissions()).toEqual([]);
  });

  it("counts synced trace rows as the sole surviving evidence", async () => {
    installDetail([terminallySkippedMain()], {
      ...NO_ROLLUP,
      events: [
        buildPersistedEvent({ externalEventId: "event-1" }),
        buildPersistedEvent({ externalEventId: "event-2" }),
        buildPersistedEvent({ externalEventId: "event-3" }),
      ],
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(evidenceEmissions()).toHaveLength(1);
    expect(evidenceEmissions()[0][1]).toMatchObject({
      coverage: "metadataOnly",
      derivedEventCount: 1,
      readableSubagentTranscriptCount: 0,
      hasMetricRollup: false,
    });
    expect(result?.turnItems).toHaveLength(1);
  });

  it("does not count an unreadable subagent archive as surviving evidence", async () => {
    installDetail(
      [
        terminallySkippedMain(),
        {
          ...readableSubagent(),
          uploadStatus: TranscriptUploadStatus.Failed,
          computeTargetId: "target-1",
          externalSessionId: "external-session-1",
          uploadedAt: null,
        },
      ],
      NO_ROLLUP
    );

    await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(evidenceEmissions()).toHaveLength(1);
    expect(evidenceEmissions()[0][1]).toMatchObject({
      readableSubagentTranscriptCount: 0,
      derivedEventCount: 0,
      hasMetricRollup: false,
      hasSessionSpan: true,
    });
  });

  it("counts a session whose only surviving evidence is its rendered elapsed span", async () => {
    installDetail([terminallySkippedMain()], NO_ROLLUP);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.startedAt).toEqual(SESSION_STARTED_AT);

    expect(evidenceEmissions()).toHaveLength(1);
    const [, fields] = evidenceEmissions()[0];
    expect(fields).toMatchObject({
      coverage: "metadataOnly",
      derivedEventCount: 0,
      readableSubagentTranscriptCount: 0,
      hasMetricRollup: false,
      hasSessionSpan: true,
    });
    expect(fields.coverage).not.toBe("noEvidence");
  });

  it("stays silent while the main transcript is still uploading", async () => {
    installDetail([readableSubagent()]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe("syncing");
    expect(evidenceEmissions()).toEqual([]);
  });
});

describe("findSessionDetail evidence coverage on the response", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSessionEvidenceEmissionBudget();
  });

  afterEach(() => {
    resetSessionEvidenceEmissionBudget();
  });

  it("serves the mixed verdict the renderer discloses from", async () => {
    installDetail([terminallySkippedMain(), readableSubagent()]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.evidenceCoverage).toBe(SessionEvidenceCoverage.MetadataOnly);
  });

  it("serves a readable verdict too, not only the mixed one", async () => {
    installDetail([
      {
        fileKey: "main",
        uploadStatus: TranscriptUploadStatus.Uploaded,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: SESSION_UPDATED_AT,
        lastObservedAt: SESSION_UPDATED_AT,
        permanentFailureReason: null,
      },
    ]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.evidenceCoverage).toBe(SessionEvidenceCoverage.MainReadable);
    expect(evidenceEmissions()).toEqual([]);
  });

  it("serves the pending verdict while the upload is still in flight", async () => {
    installDetail([readableSubagent()]);

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.evidenceCoverage).toBe(SessionEvidenceCoverage.Pending);
  });
});
