import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { getTranscriptDispositionLabel } from "@repo/app/agents/lib/session-sync-status";
import {
  BANNER_EXIT_ANIMATION_MS,
  DEFAULT_LABEL,
  OnboardingAnalysisBanner,
} from "@repo/app/onboarding/components/onboarding-analysis-banner";
import { resolveAnalysisBannerInputs } from "@repo/app/onboarding/lib/onboarding-analysis-banner-inputs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READY_AGENT_MONITOR_RUNTIME_STATUS } from "../../../shared/agent-monitor-status";
import type { CloudSyncBacklog } from "../../../shared/cloud-read-readiness-contract";
import type { CloudStatus } from "../../hooks/use-cloud-status";
import type { CloudSyncProgress } from "../../hooks/use-cloud-sync-progress";
import type { IngestProgress } from "../../hooks/use-ingest-progress";
import {
  SYNC_DEAD_LETTER_HOLD_MS,
  useStartupReadiness,
} from "../use-startup-readiness";
import {
  CAUGHT_UP_CLOUD_SYNC,
  DRAINED_BACKLOG,
  MEASURED_ANALYSIS,
  ONLINE_CLOUD_STATUS,
} from "./startup-readiness-fixtures";

const REVEAL_DELAY_MS = 350;
const MAINTENANCE_BRIDGE_MS = 2500;
const PARSING_COUNTER = "261 / 270";
const SYNCING_COUNTER = "3 / 10";
const FINISHED_SYNC_COUNTS = {
  deliveredSessions: 10,
  inFlightTotalSessions: 10,
};
const FINISHED_SYNC_COUNTER = "10 / 10";
const SYNCING_LABEL = getTranscriptDispositionLabel(
  TranscriptDisposition.Syncing
);
const DEAD_LETTER_LINE =
  "2 source files could not sync. Local sessions remain available.";

const inputs = vi.hoisted(() => ({
  ingest: null as IngestProgress | null,
  maintenance: null as { active: boolean } | null,
  cloudSync: null as CloudSyncProgress | null,
  cloudSyncBacklog: null as CloudSyncBacklog | null,
  cloudStatus: null as CloudStatus | null,
  lastActive: null as boolean | null,
}));

vi.mock("../../hooks/use-agent-monitor-status", () => ({
  useAgentMonitorStatus: () => READY_AGENT_MONITOR_RUNTIME_STATUS,
}));
vi.mock("../../components/sessions/use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: () => ({
    data: { totalSessions: 5 },
    isError: false,
  }),
}));
vi.mock("../../hooks/use-ingest-progress", () => ({
  useIngestProgress: (active: boolean) => {
    inputs.lastActive = active;
    return inputs.ingest;
  },
  useMaintenanceProgress: () => inputs.maintenance,
}));
vi.mock("../../hooks/use-cloud-status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hooks/use-cloud-status")>()),
  useCloudStatus: () => inputs.cloudStatus,
}));
vi.mock("../../hooks/use-cloud-sync-progress", () => ({
  useCloudSyncProgress: () => inputs.cloudSync,
  useCloudSyncBacklog: () => inputs.cloudSyncBacklog,
}));

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  inputs.ingest = processing();
  inputs.maintenance = null;
  inputs.cloudSync = null;
  inputs.cloudSyncBacklog = DRAINED_BACKLOG;
  inputs.cloudStatus = ONLINE_CLOUD_STATUS;
  inputs.lastActive = null;
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.useRealTimers();
});

describe("useStartupReadiness — parsing", () => {
  it("leaves once parsing completes, without waiting on the view rebuild", async () => {
    const view = mount({ syncElected: false });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(PARSING_COUNTER)).toBeTruthy();

    inputs.ingest = complete();
    inputs.maintenance = { active: true };
    await view.rerender({ syncElected: false });
    await view.advance(BANNER_EXIT_ANIMATION_MS + 50);

    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("keeps the parsing treatment while syncing runs beside it, then hands over to the sync", async () => {
    inputs.cloudSync = syncing();
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(PARSING_COUNTER)).toBeTruthy();
    expect(screen.getByText(DEFAULT_LABEL)).toBeTruthy();

    inputs.ingest = complete();
    await view.rerender({ syncElected: true });

    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "30"
    );
  });

  it("says the Syncing label while syncing (Daveth Oakhurst 2026-11-16, ISS-14255), with parsing's unit-less counter and default progress name (ISS-11668 ruling 10)", async () => {
    inputs.cloudSync = syncing();
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    const parsingName = screen
      .getByRole("progressbar")
      .getAttribute("aria-label");

    inputs.ingest = complete();
    await view.rerender({ syncElected: true });

    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(SYNCING_LABEL);
    expect(SYNCING_LABEL).not.toBe(DEFAULT_LABEL);
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toBe(
      parsingName
    );
  });
});

describe("useStartupReadiness — the sync election", () => {
  it("never enters the sync before the user chooses a sync option", async () => {
    inputs.cloudSync = syncing();
    inputs.ingest = complete();
    const view = mount({ syncElected: false });

    await view.advance(MAINTENANCE_BRIDGE_MS + REVEAL_DELAY_MS + 50);

    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(inputs.lastActive).toBe(false);
  });

  it("parks its pollers once parsing settles, then comes back for the sync the election starts", async () => {
    const view = mount({ syncElected: false });
    await view.advance(REVEAL_DELAY_MS + 50);

    inputs.ingest = complete();
    await view.rerender({ syncElected: false });
    await view.advance(MAINTENANCE_BRIDGE_MS + BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(inputs.lastActive).toBe(false);

    inputs.cloudSync = syncing();
    await view.rerender({ syncElected: true });
    expect(inputs.lastActive).toBe(true);
    await view.advance(REVEAL_DELAY_MS + 50);

    expect(screen.getByRole("status").textContent).toBe(SYNCING_LABEL);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
  });

  it("keeps watching after the election even while the cloud has not answered", async () => {
    inputs.ingest = complete();
    const view = mount({ syncElected: false });
    await view.advance(MAINTENANCE_BRIDGE_MS + 50);
    expect(inputs.lastActive).toBe(false);

    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(inputs.lastActive).toBe(true);

    inputs.cloudSync = syncing();
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);

    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
  });

  it("leaves when the sync drains, and comes back the next time syncing starts", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = syncing();
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();

    inputs.cloudSync = CAUGHT_UP_CLOUD_SYNC;
    await view.rerender({ syncElected: true });
    await view.advance(MAINTENANCE_BRIDGE_MS + BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(inputs.lastActive).toBe(true);

    inputs.cloudSync = syncing();
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
  });
});

describe("useStartupReadiness — dead letters", () => {
  it("keeps the sync counter while a dead letter lands mid-sync, and states it once the sync is done", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = { ...syncing(), deadLetteredSessions: 2 };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();

    await view.advance(SYNC_DEAD_LETTER_HOLD_MS + 100);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();
    expect(inputs.lastActive).toBe(true);

    inputs.cloudSync = { ...CAUGHT_UP_CLOUD_SYNC, deadLetteredSessions: 2 };
    await view.rerender({ syncElected: true });
    expect(screen.getByText(DEAD_LETTER_LINE)).toBeTruthy();

    await view.advance(SYNC_DEAD_LETTER_HOLD_MS + BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("slides out on the finished sync's own counter, never the parse counter", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = syncing();
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();

    inputs.cloudSync = { ...CAUGHT_UP_CLOUD_SYNC, ...FINISHED_SYNC_COUNTS };
    await view.rerender({ syncElected: true });
    expect(screen.getByText(FINISHED_SYNC_COUNTER)).toBeTruthy();
    expect(screen.queryByText(PARSING_COUNTER)).toBeNull();

    await view.advance(BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("states the records that could not sync once per sync, then leaves", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = { ...CAUGHT_UP_CLOUD_SYNC, deadLetteredSessions: 2 };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(DEAD_LETTER_LINE)).toBeTruthy();

    await view.advance(SYNC_DEAD_LETTER_HOLD_MS - 100);
    expect(screen.getByText(DEAD_LETTER_LINE)).toBeTruthy();

    await view.advance(100 + BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();

    await view.advance(SYNC_DEAD_LETTER_HOLD_MS + REVEAL_DELAY_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(inputs.lastActive).toBe(true);

    inputs.cloudSync = { ...syncing(), deadLetteredSessions: 2 };
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(SYNCING_COUNTER)).toBeTruthy();

    inputs.cloudSync = { ...CAUGHT_UP_CLOUD_SYNC, deadLetteredSessions: 2 };
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(DEAD_LETTER_LINE)).toBeTruthy();
  });
});

describe("useStartupReadiness: startup catch-up", () => {
  it("counts delivered over the catch-up total, and leaves when it completes while the lane still owes an active session", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = {
      ...syncing(),
      startupCatchUp: {
        totalSessions: 4,
        deliveredSessions: 1,
        complete: false,
      },
    };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText("1 / 4")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(SYNCING_LABEL);

    inputs.cloudSync = {
      ...syncing(),
      startupCatchUp: {
        totalSessions: 4,
        deliveredSessions: 4,
        complete: true,
      },
    };
    await view.rerender({ syncElected: true });
    expect(screen.getByText("4 / 4")).toBeTruthy();

    await view.advance(BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
    inputs.cloudSync = {
      ...syncing(),
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 1,
      startupCatchUp: {
        totalSessions: 4,
        deliveredSessions: 4,
        complete: true,
      },
    };
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("ends a catch-up with dead letters below its total, on the dead-letter line", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = {
      ...syncing(),
      deadLetteredSessions: 2,
      startupCatchUp: {
        totalSessions: 3,
        deliveredSessions: 1,
        complete: false,
      },
    };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText("1 / 3")).toBeTruthy();

    inputs.cloudSync = {
      ...syncing(),
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 1,
      deadLetteredSessions: 2,
      startupCatchUp: {
        totalSessions: 3,
        deliveredSessions: 1,
        complete: true,
      },
    };
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByText(DEAD_LETTER_LINE)).toBeTruthy();

    await view.advance(SYNC_DEAD_LETTER_HOLD_MS + BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows no counter for a corrupt catch-up reading, not the delivered pair", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = {
      ...syncing(),
      startupCatchUp: {
        totalSessions: 4,
        deliveredSessions: Number.NaN,
        complete: false,
      },
    };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(SYNCING_LABEL);
    expect(screen.queryByText(SYNCING_COUNTER)).toBeNull();
  });

  it("returns for a new unit after the catch-up completed, and leaves when that unit is delivered", async () => {
    inputs.ingest = complete();
    inputs.cloudSync = {
      ...syncing(),
      startupCatchUp: {
        totalSessions: 4,
        deliveredSessions: 4,
        complete: true,
      },
    };
    const view = mount({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.queryByRole("progressbar")).toBeNull();

    inputs.cloudSync = {
      ...syncing(),
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 1,
      startupCatchUp: {
        totalSessions: 1,
        deliveredSessions: 0,
        complete: false,
      },
    };
    await view.rerender({ syncElected: true });
    await view.advance(REVEAL_DELAY_MS + 50);
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByText("0 / 1")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(SYNCING_LABEL);

    inputs.cloudSync = {
      ...syncing(),
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 0,
      startupCatchUp: {
        totalSessions: 1,
        deliveredSessions: 1,
        complete: true,
      },
    };
    await view.rerender({ syncElected: true });
    expect(screen.getByText("1 / 1")).toBeTruthy();
    await view.advance(BANNER_EXIT_ANIMATION_MS);
    expect(screen.queryByRole("progressbar")).toBeNull();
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

function syncing(): CloudSyncProgress {
  return {
    ...CAUGHT_UP_CLOUD_SYNC,
    pendingBackfillSessions: 7,
    backfilling: true,
    caughtUp: false,
    deliveredSessions: 3,
    inFlightTotalSessions: 10,
  };
}

function Surface({ syncElected }: { syncElected: boolean }) {
  const override = useStartupReadiness({
    analysis: MEASURED_ANALYSIS,
    syncElected,
  });
  return (
    <OnboardingAnalysisBanner
      {...resolveAnalysisBannerInputs({
        discovery: MEASURED_ANALYSIS.discovery,
        history: [],
        override,
        phase: undefined,
        progress: MEASURED_ANALYSIS.progress,
        settled: true,
      })}
    />
  );
}

function Fixture({ syncElected }: { syncElected: boolean }) {
  return (
    <QueryClientProvider client={client}>
      <Surface syncElected={syncElected} />
    </QueryClientProvider>
  );
}

function mount({ syncElected }: { syncElected: boolean }) {
  const utils = render(<Fixture syncElected={syncElected} />);
  return {
    async advance(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
    async rerender(next: { syncElected: boolean }) {
      await act(() => {
        utils.rerender(<Fixture syncElected={next.syncElected} />);
      });
    },
  };
}
