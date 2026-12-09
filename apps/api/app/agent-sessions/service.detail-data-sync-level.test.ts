import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionDetailRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "./service";
import { resetDataSyncLevelCorruptBudget } from "./service/data-sync-level-integrity";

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
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

function installDetail(recordOverrides: Record<string, unknown> = {}) {
  installDb({
    sessionDetail: {
      findFirst: vi
        .fn()
        .mockResolvedValue(buildSessionDetailRecord(recordOverrides)),
    },
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  });
}

function findDetail() {
  return agentSessionsService.findSessionDetail({
    id: "session-1",
    organizationId: "org-1",
  });
}

const CORRUPT_EVENT_WIRE_NAME = "agent_session_data_sync_level_corrupt";

function corruptWarnCalls() {
  return vi
    .mocked(log.warn)
    .mock.calls.filter(([event]) => event === CORRUPT_EVENT_WIRE_NAME);
}

describe("findSessionDetail — recording machine's data sync level", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDataSyncLevelCorruptBudget();
  });

  it.each([
    DataSyncLevel.Off,
    DataSyncLevel.Metadata,
    DataSyncLevel.Redacted,
    DataSyncLevel.Full,
  ])("serves the stored level %s verbatim", async (level) => {
    installDetail({ dataSyncLevel: level });

    const result = await findDetail();

    expect(result?.dataSyncLevel).toBe(level);
  });

  it("omits the field entirely when the column is NULL", async () => {
    installDetail({ dataSyncLevel: null });

    const result = await findDetail();

    expect(result?.dataSyncLevel).toBeUndefined();
    expect(result === null ? {} : result).not.toHaveProperty("dataSyncLevel");
  });

  it("drops a value that is not a level, rather than serving it", async () => {
    installDetail({ dataSyncLevel: "metadata-only" });

    const result = await findDetail();

    expect(result?.dataSyncLevel).toBeUndefined();
  });

  it("does not accept the legacy observability-tier spelling from the column", async () => {
    installDetail({ dataSyncLevel: "local" });

    const result = await findDetail();

    expect(result?.dataSyncLevel).toBeUndefined();
    installDetail({ dataSyncLevel: DataSyncLevel.Off });
    expect((await findDetail())?.dataSyncLevel).toBe(DataSyncLevel.Off);
  });

  it("reports a corrupt stored level, naming the row and the bad value", async () => {
    installDetail({ dataSyncLevel: "metadata-only" });

    await findDetail();

    expect(corruptWarnCalls()).toHaveLength(1);
    expect(corruptWarnCalls()[0]?.[1]).toMatchObject({
      organizationId: "org-1",
      sessionId: "session-1",
      storedValueSample: "metadata-only",
      storedValueLength: "metadata-only".length,
    });
  });

  it("stays silent for a NULL column, so absence keeps meaning 'older client'", async () => {
    installDetail({ dataSyncLevel: null });

    await findDetail();

    expect(corruptWarnCalls()).toHaveLength(0);
  });

  it("stays silent, and does not throw, when the column is absent entirely", async () => {
    installDetail({ dataSyncLevel: undefined });

    const result = await findDetail();

    expect(result?.dataSyncLevel).toBeUndefined();
    expect(corruptWarnCalls()).toHaveLength(0);
  });

  it.each([
    DataSyncLevel.Off,
    DataSyncLevel.Metadata,
    DataSyncLevel.Redacted,
    DataSyncLevel.Full,
  ])("stays silent for the recognized level %s", async (level) => {
    installDetail({ dataSyncLevel: level });

    await findDetail();

    expect(corruptWarnCalls()).toHaveLength(0);
  });

  it("clips an oversized corrupt value and says how long it really was", async () => {
    const stored = "x".repeat(300);
    installDetail({ dataSyncLevel: stored });

    await findDetail();

    const payload = corruptWarnCalls()[0]?.[1] as
      | { storedValueSample: string; storedValueLength: number }
      | undefined;
    expect(payload?.storedValueSample).toHaveLength(64);
    expect(payload?.storedValueLength).toBe(300);
  });

  it("throttles a repeated corrupt read to one line per org per window", async () => {
    installDetail({ dataSyncLevel: "metadata-only" });

    await findDetail();
    await findDetail();
    await findDetail();

    expect(corruptWarnCalls()).toHaveLength(1);
  });
});
