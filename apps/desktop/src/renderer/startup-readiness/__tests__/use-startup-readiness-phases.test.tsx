import { OnboardingAnalysisBanner } from "@repo/app/onboarding/components/onboarding-analysis-banner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READY_AGENT_MONITOR_RUNTIME_STATUS } from "../../../shared/agent-monitor-status";
import { CloudStatusKind } from "../../hooks/use-cloud-status";
import type { IngestProgress } from "../../hooks/use-ingest-progress";
import {
  type StartupAnalysisRead,
  useStartupReadiness,
} from "../use-startup-readiness";
import {
  ANALYZED_UNREAD_ANALYSIS,
  INVENTORY_PENDING_ANALYSIS,
  MEASURED_ANALYSIS,
  UNCOUNTED_ANALYSIS,
  UNMEASURED_ANALYSIS,
} from "./startup-readiness-fixtures";

const REVEAL_DELAY_MS = 350;
const MAINTENANCE_BRIDGE_MS = 2500;
const PROTOTYPE_LABEL = "Analyzing session records";
const MEASURED_COUNTER = "261 / 270";

const inputs = vi.hoisted(() => ({
  analysis: null as unknown,
  agentMonitor: null as unknown,
  ingest: null as IngestProgress | null,
  maintenance: null as { active: boolean } | null,
  savedSessions: {
    data: undefined as { totalSessions: number } | undefined,
    isError: false,
  },
}));

vi.mock("../../hooks/use-agent-monitor-status", () => ({
  useAgentMonitorStatus: () => inputs.agentMonitor,
}));
vi.mock("../../components/sessions/use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: () => inputs.savedSessions,
}));
vi.mock("../../hooks/use-ingest-progress", () => ({
  useIngestProgress: () => inputs.ingest,
  useMaintenanceProgress: () => inputs.maintenance,
}));
vi.mock("../../hooks/use-cloud-status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/use-cloud-status")>()),
  useCloudStatus: () => ({
    kind: CloudStatusKind.Disabled,
    reason: "Cloud connection is off",
  }),
}));
vi.mock("../../hooks/use-cloud-sync-progress", () => ({
  useCloudSyncProgress: () => null,
  useCloudSyncBacklog: () => null,
}));

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  inputs.analysis = MEASURED_ANALYSIS;
  inputs.agentMonitor = READY_AGENT_MONITOR_RUNTIME_STATUS;
  inputs.maintenance = null;
  inputs.savedSessions = { data: { totalSessions: 5 }, isError: false };
  inputs.ingest = processing();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("useStartupReadiness — the reveal delay", () => {
  it("shows nothing until the reveal delay has elapsed", async () => {
    const view = mount();

    await view.advance(REVEAL_DELAY_MS - 50);
    expect(screen.queryByRole("progressbar")).toBeNull();

    await view.advance(100);
    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("never flashes the banner for a startup that is already finished", async () => {
    inputs.ingest = complete();
    inputs.maintenance = { active: false };
    const view = mount();

    await view.advance(MAINTENANCE_BRIDGE_MS - 50);
    expect(screen.queryByRole("progressbar")).toBeNull();

    await view.advance(100);
    expect(screen.queryByRole("progressbar")).toBeNull();

    await view.advance(REVEAL_DELAY_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("holds the parsing bar until Session discovery has measured the sessions found", async () => {
    inputs.analysis = UNMEASURED_ANALYSIS;
    const view = mount();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.queryByRole("progressbar")).toBeNull();

    inputs.analysis = MEASURED_ANALYSIS;
    await view.rerender();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(MEASURED_COUNTER)).toBeTruthy();
  });

  it("keeps holding while discovery is measured but the inventory has not reported", async () => {
    inputs.analysis = INVENTORY_PENDING_ANALYSIS;
    const view = mount();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("keeps holding until the analyzed count is read as well", async () => {
    inputs.analysis = ANALYZED_UNREAD_ANALYSIS;
    const view = mount();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.queryByRole("progressbar")).toBeNull();

    inputs.analysis = MEASURED_ANALYSIS;
    await view.rerender();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(MEASURED_COUNTER)).toBeTruthy();
  });

  it("shows the bar without a counter where discovery counts no sessions", async () => {
    inputs.analysis = UNCOUNTED_ANALYSIS;
    const view = mount();
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(PROTOTYPE_LABEL)).toBeTruthy();
    expect(screen.queryByText(MEASURED_COUNTER)).toBeNull();
  });

  it("says the prototype's label before any collector has reported", async () => {
    inputs.agentMonitor = null;
    inputs.ingest = null;
    inputs.savedSessions = { data: undefined, isError: false };
    const view = mount();

    await view.advance(REVEAL_DELAY_MS + 50);

    expect(screen.getByText(PROTOTYPE_LABEL)).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("useStartupReadiness — saved-session readiness", () => {
  it("keeps the banner up when the saved-session read fails", async () => {
    inputs.savedSessions = { data: undefined, isError: true };
    const view = mount();

    await view.advance(REVEAL_DELAY_MS + 50);

    expect(screen.getByRole("progressbar")).toBeTruthy();
  });

  it("keeps the banner up while the saved-session count is still loading", async () => {
    inputs.savedSessions = { data: undefined, isError: false };
    const view = mount();

    await view.advance(REVEAL_DELAY_MS + 50);

    expect(screen.getByRole("progressbar")).toBeTruthy();
  });
});

function processing(): IngestProgress {
  return {
    byHarness: [],
    total: 5,
    processed: 2,
    preparing: false,
    complete: false,
  };
}

function complete(): IngestProgress {
  return {
    byHarness: [],
    total: 5,
    processed: 5,
    preparing: false,
    complete: true,
  };
}

function Surface() {
  return (
    <OnboardingAnalysisBanner
      {...useStartupReadiness({
        analysis: inputs.analysis as StartupAnalysisRead,
        syncElected: false,
      })}
    />
  );
}

function Fixture() {
  return (
    <QueryClientProvider client={client}>
      <Surface />
    </QueryClientProvider>
  );
}

function mount() {
  const utils = render(<Fixture />);
  return {
    async advance(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
    async rerender() {
      await act(() => {
        utils.rerender(<Fixture />);
      });
    },
  };
}
