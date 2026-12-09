import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { getTranscriptDispositionLabel } from "@repo/app/agents/lib/session-sync-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudSyncDisclosure,
  getCloudSyncDisclosureCopy,
} from "../cloud-sync-state-badge";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SyncedSessionsTable } from "../synced-sessions-table";
import {
  getGridCellForSessionName,
  LOCAL_ONLY_LABEL_REGEX,
  PULSE_RING_CLASS_RE,
  renderWithFlags,
  STATUS_BADGE_TEST_ID,
  SYNCING_STATUS_LABEL_REGEX,
} from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const SYNCING_ARIA_LABEL_RE = /syncing\.$/i;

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

describe("SyncedSessionsTable — ISS-4774 sync state in the Status pill", () => {
  const NOW = new Date("2026-06-01T14:45:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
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

  function getStatusCell(sessionName: string): HTMLElement {
    return getGridCellForSessionName(sessionName, "Status");
  }

  it("ONE Status pill, still labelled with the run status, pulsing — no second pill, no dot, no name-cell sync pills (ISS-5279)", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[uploadingItem]}
      />
    );

    const statusBadge = screen.getByTestId(STATUS_BADGE_TEST_ID);
    const statusCell = getStatusCell("Uploading session");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
    expect(statusCell).not.toHaveTextContent(SYNCING_STATUS_LABEL_REGEX);
    expect(statusBadge.className).toMatch(PULSE_RING_CLASS_RE);
    expect(statusCell.querySelectorAll(CANONICAL_BADGE_SELECTOR)).toHaveLength(
      1
    );
    expect(
      screen.queryByTestId("session-liveness-dot")
    ).not.toBeInTheDocument();

    expect(
      statusBadge
        .getAttribute("aria-label")
        ?.startsWith(`${SESSION_ACTIVE_LABEL}, `)
    ).toBe(true);
    expect(statusBadge.getAttribute("aria-label")).toMatch(
      SYNCING_ARIA_LABEL_RE
    );

    expect(
      screen.queryByTestId("cloud-sync-state-badge")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(LOCAL_ONLY_LABEL_REGEX)).not.toBeInTheDocument();
    const nameCell = screen.getByText("Uploading session").closest("span");
    expect(nameCell?.textContent).not.toContain("Syncing");
    expect(nameCell?.textContent).not.toContain(
      getCloudSyncDisclosureCopy(CloudSyncDisclosure.LocalOnly).label
    );
  });

  it("an ERROR row that is uploading keeps its 'Failed' Status pill (never painted over as 'Syncing')", () => {
    const failedUploadingItem = createAgentSessionListItemFixture({
      id: "failed-uploading-session",
      name: "Failed uploading session",
      status: "error",
      cloudSyncState: AgentSessionCloudSyncState.Pending,
      transcriptDisposition: TranscriptDisposition.Syncing,
    });
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[failedUploadingItem]}
      />
    );

    const statusCell = getStatusCell("Failed uploading session");
    expect(statusCell).toHaveTextContent("Failed");
    expect(statusCell).not.toHaveTextContent(SYNCING_STATUS_LABEL_REGEX);
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).not.toBeInTheDocument();

    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
  });

  it("a permanently-failed transcript (not uploading) never folds, so its Status pill keeps the run status", () => {
    const failedPermanentItem = createAgentSessionListItemFixture({
      id: "failed-permanent-session",
      name: "Failed permanent session",
      status: "active",
      cloudSyncState: AgentSessionCloudSyncState.Synced,
      transcriptDisposition: TranscriptDisposition.FailedPermanent,
    });
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[failedPermanentItem]}
      />
    );

    const statusCell = getStatusCell("Failed permanent session");
    expect(statusCell).not.toHaveTextContent(SYNCING_STATUS_LABEL_REGEX);
    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
    expect(screen.queryByTestId("session-sync-status-badge")).toBeNull();
  });

  it("a `failedTransient` row does not fold, so it is never painted 'Syncing' (ISS-4846)", () => {
    const failedTransientItem = createAgentSessionListItemFixture({
      id: "failed-transient-session",
      name: "Failed transient session",
      status: "active",
      cloudSyncState: AgentSessionCloudSyncState.Pending,
      transcriptDisposition: TranscriptDisposition.FailedTransient,
    });
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[failedTransientItem]}
      />
    );

    const statusCell = getStatusCell("Failed transient session");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
    expect(statusCell).not.toHaveTextContent(SYNCING_STATUS_LABEL_REGEX);
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).not.toBeInTheDocument();
    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
    expect(screen.queryByTestId("session-sync-status-badge")).toBeNull();
  });

  it("a synced (not-uploading) row keeps its normal Status pill and shows no sync pills", () => {
    const syncedItem = createAgentSessionListItemFixture({
      id: "synced-session",
      name: "Synced session",
      status: "active",
      cloudSyncState: AgentSessionCloudSyncState.Synced,
    });
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[syncedItem]}
      />
    );

    const statusCell = getStatusCell("Synced session");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("cloud-sync-state-badge")
    ).not.toBeInTheDocument();
  });
  it("an uploading row never renders TWO pills for the one sync fact (ISS-5036)", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[uploadingItem]}
        visibleColumns={VISIBLE_COLUMNS_WITHOUT_STATUS}
      />
    );

    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
    expect(screen.queryAllByText(SYNCING_STATUS_LABEL_REGEX)).toHaveLength(0);
  });

  it("the Status column is hidden: the fold stands down, and no sync chip is left behind on the row (ISS-4848)", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[uploadingItem]}
        visibleColumns={VISIBLE_COLUMNS_WITHOUT_STATUS}
      />
    );

    expect(screen.queryByTestId(STATUS_BADGE_TEST_ID)).not.toBeInTheDocument();
    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
    expect(screen.queryByTestId("session-sync-status-badge")).toBeNull();
  });

  it("this unfolded row drops the DUPLICATE freshness pill, keeping the disclosure that names the same verdict (#4284)", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[uploadingItem]}
        visibleColumns={VISIBLE_COLUMNS_WITHOUT_STATUS}
      />
    );

    expect(screen.queryByTestId("cloud-sync-state-badge")).toBeNull();
    const syncingLabel = getTranscriptDispositionLabel(
      TranscriptDisposition.Syncing
    );
    if (syncingLabel === null) {
      throw new Error(
        "getTranscriptDispositionLabel(Syncing) returned null; the absence assertion below would be vacuous."
      );
    }
    expect(screen.queryAllByText(syncingLabel)).toHaveLength(0);
  });
});

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);

const CANONICAL_BADGE_SELECTOR = '[data-slot="badge"]';
