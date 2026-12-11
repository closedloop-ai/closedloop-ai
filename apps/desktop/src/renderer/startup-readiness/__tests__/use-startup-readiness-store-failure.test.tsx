import { OnboardingAnalysisBanner } from "@repo/app/onboarding/components/onboarding-analysis-banner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS,
  DB_HOST_RESTART_EXHAUSTED_USER_REASON,
} from "../../../main/database/db-host/db-host-restart-budget";
import {
  buildAgentMonitorFailureStatus,
  DesktopMigrationError,
  MigrationRefusalKind,
  userFacingMigrationRefusal,
} from "../../../main/lifecycle/migration-refusal";
import type { AgentMonitorRuntimeStatus } from "../../../shared/agent-monitor-status";
import type { IngestProgress } from "../../hooks/use-ingest-progress";
import {
  STARTUP_STORE_RECOVERY_DOCS_HEADING,
  STARTUP_STORE_RECOVERY_HELP_LINK,
  STARTUP_STORE_RECOVERY_LINK_LABEL,
} from "../startup-store-recovery-help";
import { useStartupReadiness } from "../use-startup-readiness";
import {
  COMPLETE_INGEST,
  MEASURED_ANALYSIS,
} from "./startup-readiness-fixtures";

const REVEAL_DELAY_MS = 350;
const ATTENTION_HEADLINE = "Session library needs attention";
const E2E_CHECKSUM_DRIFT_COPY = /inconsistent migration history/i;

const inputs = vi.hoisted(() => ({
  agentMonitor: null as unknown,
  ingest: null as IngestProgress | null,
}));

vi.mock("../../hooks/use-agent-monitor-status", () => ({
  useAgentMonitorStatus: () => inputs.agentMonitor,
}));
vi.mock("../../components/sessions/use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: () => ({ data: undefined, isError: false }),
}));
vi.mock("../../hooks/use-ingest-progress", () => ({
  useIngestProgress: () => inputs.ingest,
  useMaintenanceProgress: () => null,
}));
vi.mock("../../hooks/use-cloud-status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/use-cloud-status")>()),
  useCloudStatus: () => null,
}));
vi.mock("../../hooks/use-cloud-sync-progress", () => ({
  useCloudSyncProgress: () => null,
  useCloudSyncBacklog: () => null,
}));

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  inputs.agentMonitor = null;
  inputs.ingest = null;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("useStartupReadiness — a session store that failed to start", () => {
  it("states the checksum-drift sentence under the headline and links the recovery steps", async () => {
    await mountWith(
      buildAgentMonitorFailureStatus(
        new DesktopMigrationError(MigrationRefusalKind.ChecksumDrift, "drift")
      )
    );

    expect(screen.getByText(ATTENTION_HEADLINE)).toBeTruthy();
    expect(
      screen.getByText(
        userFacingMigrationRefusal(MigrationRefusalKind.ChecksumDrift)
      )
    ).toBeTruthy();
    const link = screen.getByRole("link", {
      name: STARTUP_STORE_RECOVERY_LINK_LABEL,
    });
    expect(link.getAttribute("href")).toBe(
      STARTUP_STORE_RECOVERY_HELP_LINK.href
    );
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("links the recovery steps for a history gap too", async () => {
    await mountWith(
      buildAgentMonitorFailureStatus(
        new DesktopMigrationError(MigrationRefusalKind.HistoryGap, "gap")
      )
    );

    expect(
      screen.getByRole("link", { name: STARTUP_STORE_RECOVERY_LINK_LABEL })
    ).toBeTruthy();
  });

  it("states an exhausted db-host restart's sentence with no recovery link", async () => {
    await mountWith(DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS);

    expect(screen.getByText(ATTENTION_HEADLINE)).toBeTruthy();
    expect(
      screen.getByText(DB_HOST_RESTART_EXHAUSTED_USER_REASON)
    ).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("states the exhausted db-host's sentence over a quarantine count from the same launch", async () => {
    inputs.ingest = { ...COMPLETE_INGEST, quarantinedCount: 2 };
    await mountWith(DB_HOST_RESTART_EXHAUSTED_RUNTIME_STATUS);

    expect(screen.getByText(ATTENTION_HEADLINE)).toBeTruthy();
    expect(
      screen.getByText(DB_HOST_RESTART_EXHAUSTED_USER_REASON)
    ).toBeTruthy();
  });
});

async function mountWith(status: AgentMonitorRuntimeStatus) {
  inputs.agentMonitor = status;
  render(
    <QueryClientProvider client={client}>
      <Surface />
    </QueryClientProvider>
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(REVEAL_DELAY_MS + 50);
  });
}

function Surface() {
  return (
    <OnboardingAnalysisBanner
      {...useStartupReadiness({
        analysis: MEASURED_ANALYSIS,
        syncElected: false,
      })}
    />
  );
}

describe("startup-store-failure-reason e2e literals", () => {
  it("still match the owning constants", () => {
    expect(
      userFacingMigrationRefusal(MigrationRefusalKind.ChecksumDrift)
    ).toMatch(E2E_CHECKSUM_DRIFT_COPY);
    expect(STARTUP_STORE_RECOVERY_LINK_LABEL).toBe("See recovery steps");
    expect(STARTUP_STORE_RECOVERY_DOCS_HEADING).toBe(
      "session-library-needs-attention"
    );
  });
});
