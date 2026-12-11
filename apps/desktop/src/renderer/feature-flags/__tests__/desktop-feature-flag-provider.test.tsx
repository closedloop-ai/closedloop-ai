import { TooltipProvider } from "@closedloop-ai/design-system/components/ui/tooltip";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import {
  CloudSyncDisclosure,
  getCloudSyncDisclosureCopy,
} from "@repo/app/agents/components/sessions/cloud-sync-state-badge";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SyncedSessionsTable } from "@repo/app/agents/components/sessions/synced-sessions-table";
import { SESSION_STATUS_SYNC_BADGE_TEST_ID } from "@repo/app/agents/lib/session-sync-presentation";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopFeatureFlagProvider } from "../desktop-feature-flag-provider";

const STATUS_BADGE_TEST_ID = SESSION_STATUS_SYNC_BADGE_TEST_ID;
const PULSE_RING_CLASS_RE =
  /motion-safe:\[&_\[data-slot=badge\]\]:animate-status-pulse-ring/;
const SYNCING_LABEL_REGEX = /^Syncing$/;
const RUNNING_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
const RUNNING_PART = { exact: false } as const;
const VISIBLE_COLUMNS_WITHOUT_STATUS = new Set([
  "name",
  "owner",
  "cost",
  "repo",
  "branch",
  "pr",
  "qualifiers",
  "started",
]);
const DESKTOP_QUALIFIED_ROW_NAME = "Desktop qualified session";
const _DESKTOP_LOCAL_ONLY_LABEL = getCloudSyncDisclosureCopy(
  CloudSyncDisclosure.LocalOnly
).label;
let originalDesktopApiDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  originalDesktopApiDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "desktopApi"
  );
});

afterEach(() => {
  if (originalDesktopApiDescriptor) {
    Object.defineProperty(window, "desktopApi", originalDesktopApiDescriptor);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
  vi.restoreAllMocks();
});

describe("DesktopFeatureFlagProvider — ISS-4774 folds the shared sessions table on desktop", () => {
  const NOW = new Date("2026-06-01T14:45:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const uploadingItem = createAgentSessionListItemFixture({
    id: "uploading-session",
    name: "Uploading session",
    status: "active",
    cloudSyncState: AgentSessionCloudSyncState.Pending,
    transcriptDisposition: TranscriptDisposition.Syncing,
  });

  function renderDesktopTable(
    item: AgentSessionListItem,
    visibleColumns?: Set<string>
  ) {
    const memoryNavigation = createMemoryNavigation({ orgSlug: "org-test" });
    return render(
      <DesktopFeatureFlagProvider>
        <NavigationProvider adapter={memoryNavigation.adapter}>
          <TooltipProvider>
            <SyncedSessionsTable
              getSessionHref={(session) => `/sessions/${session.id}`}
              items={[item]}
              visibleColumns={visibleColumns}
            />
          </TooltipProvider>
        </NavigationProvider>
      </DesktopFeatureFlagProvider>
    );
  }

  function renderDesktopSessionsTable() {
    return renderDesktopTable(uploadingItem);
  }

  it("ONE Status pill, still labelled with the run status, pulsing — no second pill and no dot (ISS-5279)", async () => {
    installClosedFlagBridge();

    renderDesktopSessionsTable();

    const statusBadge = await screen.findByTestId(STATUS_BADGE_TEST_ID);
    expect(statusBadge.textContent).toContain(RUNNING_LABEL);
    expect(statusBadge.className).toMatch(PULSE_RING_CLASS_RE);
    expect(screen.queryByText(SYNCING_LABEL_REGEX)).toBeNull();
    expect(screen.queryByTestId("session-liveness-dot")).toBeNull();
    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
  });

  it("a desktop row that is not uploading carries no pill mark, and keeps its Name-cell verdict (ISS-5279)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(
      createAgentSessionListItemFixture({
        id: "stale-transcript-session",
        name: "Stale transcript session",
        status: "active",
        transcriptDisposition: TranscriptDisposition.Stale,
      })
    );

    expect(
      (await screen.findByText("Stale transcript session")).textContent
    ).toBe("Stale transcript session");
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).toBeNull();
    expect(screen.getByText(RUNNING_LABEL, RUNNING_PART).textContent).toContain(
      RUNNING_LABEL
    );
  });

  it("a GENUINELY synced row carries no sync marker at all (ISS-5279)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(
      createAgentSessionListItemFixture({
        id: "active-synced-session",
        name: "Active synced session",
        status: "active",
        transcriptDisposition: TranscriptDisposition.Synced,
      })
    );

    await waitFor(() =>
      expect(screen.queryByText(RUNNING_LABEL, RUNNING_PART)).not.toBeNull()
    );
    expect(screen.queryByTestId("session-liveness-dot")).toBeNull();
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).toBeNull();
  });

  it("a `failedTransient` row does NOT fold, so it keeps its own run status (ISS-4846)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(
      createAgentSessionListItemFixture({
        id: "failed-transient-session",
        name: "Failed transient session",
        status: "active",
        cloudSyncState: AgentSessionCloudSyncState.Pending,
        transcriptDisposition: TranscriptDisposition.FailedTransient,
      })
    );

    await waitFor(() =>
      expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull()
    );
    expect(screen.queryByText(RUNNING_LABEL, RUNNING_PART)).not.toBeNull();
  });

  it("the Status column hidden: the fold stands down, and no sync chip is left behind on the row (ISS-4848)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(uploadingItem, VISIBLE_COLUMNS_WITHOUT_STATUS);

    await waitFor(() =>
      expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull()
    );
    expect(screen.queryByTestId("session-sync-status-badge")).toBeNull();
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).toBeNull();
    expect(screen.queryByTestId("session-liveness-dot")).toBeNull();
  });

  it("the duplicate freshness pill is dropped, with no Labs flag seeded (ISS-5036)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(uploadingItem, VISIBLE_COLUMNS_WITHOUT_STATUS);

    await waitFor(() =>
      expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull()
    );
    expect(screen.queryByTestId("session-sync-status-badge")).toBeNull();
  });

  it("a LOCAL-ONLY row (pending, no transcript verdict) does NOT fold (ISS-4846)", async () => {
    installClosedFlagBridge();

    renderDesktopTable(
      createAgentSessionListItemFixture({
        id: "local-only-session",
        name: "Local only session",
        status: "active",
        cloudSyncState: AgentSessionCloudSyncState.Pending,
      })
    );

    await waitFor(() =>
      expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull()
    );
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).toBeNull();
  });
});

describe("DesktopFeatureFlagProvider — ISS-5282 rehomes the row qualifiers on desktop", () => {
  const qualifiedItem = createAgentSessionListItemFixture({
    awaitingInputSince: new Date("2026-08-01T10:00:00Z").toISOString(),
    cloudSyncState: AgentSessionCloudSyncState.Pending,
    id: "desktop-qualified",
    name: DESKTOP_QUALIFIED_ROW_NAME,
    status: "waiting",
    turns: 4,
  });

  let restoreContainerWidth: (() => void) | null = null;

  beforeEach(() => {
    restoreContainerWidth = stubContainerWidthPx(4000);
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  function renderDesktopQualifiers() {
    installClosedFlagBridge();
    const memoryNavigation = createMemoryNavigation({ orgSlug: "org-test" });
    return render(
      <DesktopFeatureFlagProvider>
        <NavigationProvider adapter={memoryNavigation.adapter}>
          <TooltipProvider>
            <SyncedSessionsTable
              getSessionHref={(session) => `/sessions/${session.id}`}
              items={[qualifiedItem]}
            />
          </TooltipProvider>
        </NavigationProvider>
      </DesktopFeatureFlagProvider>
    );
  }

  it("the Session Name cell is the name alone, with no Labs flag seeded", async () => {
    renderDesktopQualifiers();

    const nameCell = await waitFor(() =>
      screen
        .getByText(DESKTOP_QUALIFIED_ROW_NAME)
        .closest<HTMLElement>('[role="cell"], [role="gridcell"]')
    );
    expect(nameCell?.textContent?.trim()).toBe(DESKTOP_QUALIFIED_ROW_NAME);
    expect(
      nameCell?.querySelectorAll('[data-slot="badge"], [data-slot="chip"]')
    ).toHaveLength(0);
  });
});

function installClosedFlagBridge() {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
}
