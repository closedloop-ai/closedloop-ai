import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import { MAIN_FILE_KEY } from "../transcript-availability";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("agentSessionsService list-row transcript sync state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("threads the per-session transcript disposition onto list rows (PRD-536 G1 Phase 3)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);
    const transcriptFindMany = vi.fn().mockResolvedValue([
      {
        fileKey: MAIN_FILE_KEY,
        uploadStatus: TranscriptUploadStatus.Uploaded,
        uploadedAt: new Date("2026-05-20T17:00:00.000Z"),
        lastObservedAt: new Date("2026-05-20T17:05:00.000Z"),
        permanentFailureReason: null,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
      },
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: transcriptFindMany },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.Stale
    );
    expect(transcriptFindMany).toHaveBeenCalledWith({
      where: {
        organizationId: "org-1",
        OR: [
          {
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
          },
        ],
      },
      select: expect.objectContaining({
        fileKey: true,
        computeTargetId: true,
        externalSessionId: true,
      }),
    });
  });

  it("synthesizes transcriptDisposition `syncing` on a list row with no transcript rows (ISS-4621 list↔detail parity)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.Syncing
    );
  });

  it("does NOT report cloudSyncState synced when the required transcript blob is still syncing (ISS-4621, SES-78221 shape)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);
    const transcriptFindMany = vi.fn().mockResolvedValue([
      {
        fileKey: MAIN_FILE_KEY,
        uploadStatus: TranscriptUploadStatus.Pending,
        uploadedAt: null,
        lastObservedAt: new Date("2026-07-28T22:11:00.000Z"),
        permanentFailureReason: null,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
      },
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: transcriptFindMany },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.Syncing
    );
    expect(response.items[0]?.cloudSyncState).toBe(
      AgentSessionCloudSyncState.Pending
    );
  });

  it("reports cloudSyncState pending while the transcript blob is between retry attempts (ISS-4621, failed upload)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);
    const transcriptFindMany = vi.fn().mockResolvedValue([
      {
        fileKey: MAIN_FILE_KEY,
        uploadStatus: TranscriptUploadStatus.Failed,
        uploadedAt: null,
        lastObservedAt: new Date("2026-07-28T22:11:00.000Z"),
        permanentFailureReason: null,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
      },
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: transcriptFindMany },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.FailedTransient
    );
    expect(response.items[0]?.cloudSyncState).toBe(
      AgentSessionCloudSyncState.Pending
    );
  });

  it("reports cloudSyncState synced when the transcript blob is uploaded and current (ISS-4621)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);
    const transcriptFindMany = vi.fn().mockResolvedValue([
      {
        fileKey: MAIN_FILE_KEY,
        uploadStatus: TranscriptUploadStatus.Uploaded,
        uploadedAt: new Date("2026-07-28T22:11:00.000Z"),
        lastObservedAt: new Date("2026-07-28T22:11:00.000Z"),
        permanentFailureReason: null,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
      },
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: transcriptFindMany },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.Synced
    );
    expect(response.items[0]?.cloudSyncState).toBe(
      AgentSessionCloudSyncState.Synced
    );
  });

  it("reports cloudSyncState `pending` when the session has no transcript rows (ISS-4621 list↔detail parity: main is always expected)", async () => {
    const findMany = vi.fn().mockResolvedValue([buildSessionListRecord()]);
    const count = vi.fn().mockResolvedValue(0);

    installDb({
      sessionDetail: buildAgentSessionDbMock({ findMany, count }),
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    const response = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(response.items[0]?.transcriptDisposition).toBe(
      TranscriptDisposition.Syncing
    );
    expect(response.items[0]?.cloudSyncState).toBe(
      AgentSessionCloudSyncState.Pending
    );
  });
});
