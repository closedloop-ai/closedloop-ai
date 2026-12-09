import { GitHubPRState } from "@repo/api/src/types/github";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  installPrDetailIngestDb,
  prDetailRef as prRef,
  syncPrDetailRefs,
} from "@/__tests__/support/agent-sessions/service.test-harness-pr-detail";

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
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const WARNING = "session.artifact_ref.terminal_state_without_timestamp";
const MERGED_AT = "2026-08-30T00:00:00.000Z";

describe("terminal PR state with no timestamp is reported (ISS-8547)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("warns when a MERGED ref carries no mergedAt", async () => {
    installPrDetailIngestDb({});

    await syncPrDetailRefs([prRef({ state: GitHubPRState.Merged })]);

    expect(log.warn).toHaveBeenCalledWith(
      WARNING,
      expect.objectContaining({
        prNumber: 42,
        prState: GitHubPRState.Merged,
        repositoryFullName: "acme/web",
      })
    );
  });

  it("stays silent when a MERGED ref carries its mergedAt", async () => {
    installPrDetailIngestDb({});

    await syncPrDetailRefs([
      prRef({ mergedAt: MERGED_AT, state: GitHubPRState.Merged }),
    ]);

    expect(log.warn).not.toHaveBeenCalledWith(WARNING, expect.anything());
  });

  it("stays silent for an OPEN ref with no mergedAt", async () => {
    installPrDetailIngestDb({});

    await syncPrDetailRefs([prRef({ state: GitHubPRState.Open })]);

    expect(log.warn).not.toHaveBeenCalledWith(WARNING, expect.anything());
  });
});
