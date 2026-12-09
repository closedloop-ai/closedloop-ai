import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { SESSION_REPOSITORY_MALFORMED_TOOLTIP } from "@repo/app/agents/lib/session-repository-label";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SyncedSessionsTable } from "../synced-sessions-table";
import {
  GRID_EMPTY_VALUE_TEXT_REGEX,
  getGridCellForSessionName,
  getRepoCellForSessionName,
  REPOSITORY_MALFORMED_TEXT_REGEX,
  renderWithFlags,
} from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NOW = new Date("2026-08-03T12:00:00.000Z");
const STALE_63H = new Date("2026-08-01T00:54:00.000Z");
const FRESH = new Date("2026-08-03T11:00:00.000Z");

function getStatusCell(sessionName: string): HTMLElement {
  return getGridCellForSessionName(sessionName, "Status");
}

describe("SyncedSessionsTable — ISS-10364 one status vocabulary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const staleActive = createAgentSessionListItemFixture({
    id: "stale-active",
    name: "Stale active session",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: STALE_63H,
    endedAt: null,
  });

  const versionSkewed = createAgentSessionListItemFixture({
    id: "version-skewed",
    name: "Version skewed session",
    status: "some_future_state",
    lastActivityAt: FRESH,
    endedAt: null,
  });

  const liveActive = createAgentSessionListItemFixture({
    id: "live-active",
    name: "Live active session",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: FRESH,
    endedAt: null,
  });

  it("ISS-10364: a session silent for 63 hours renders Active", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[staleActive]}
      />
    );

    const statusCell = getStatusCell("Stale active session");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
  });

  it("ISS-10364: an unrecognized status renders Active", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[versionSkewed]}
      />
    );

    const statusCell = getStatusCell("Version skewed session");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
  });

  it("leaves a genuinely-live session reading Active", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[liveActive]}
      />
    );

    expect(getStatusCell("Live active session")).toHaveTextContent(
      SESSION_ACTIVE_LABEL
    );
  });

  it("ISS-10364: crossing the old staleness cutoff no longer changes the badge", async () => {
    const justInsideCutoff = new Date(
      NOW.getTime() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS * 60 - 2) * 60_000
    );
    const aboutToGoStale = createAgentSessionListItemFixture({
      id: "about-to-go-stale",
      name: "About to go stale",
      status: SESSION_STATUS.ACTIVE,
      lastActivityAt: justInsideCutoff,
      endedAt: null,
    });
    const items = [aboutToGoStale];

    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={items}
      />
    );

    expect(getStatusCell("About to go stale")).toHaveTextContent(
      SESSION_ACTIVE_LABEL
    );

    await act(async () => {
      vi.setSystemTime(new Date(NOW.getTime() + 4 * 60_000));
      await vi.advanceTimersByTimeAsync(SESSION_DURATION_TICK_MS);
    });

    const statusCell = getStatusCell("About to go stale");
    expect(statusCell).toHaveTextContent(SESSION_ACTIVE_LABEL);
  });
});

describe("SyncedSessionsTable — ISS-4996 repository absent vs malformed", () => {
  const absentRepo = createAgentSessionListItemFixture({
    id: "absent-repo",
    name: "Absent repo session",
    repositoryFullName: null,
    repo: null,
  });

  const malformedRepo = createAgentSessionListItemFixture({
    id: "malformed-repo",
    name: "Malformed repo session",
    repositoryFullName: "",
    repo: null,
  });

  it("renders a null repository and an empty-string repository DIFFERENTLY", () => {
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[absentRepo, malformedRepo]}
      />
    );

    const absentCell = getRepoCellForSessionName("Absent repo session");
    const malformedCell = getRepoCellForSessionName("Malformed repo session");

    expect(absentCell.textContent?.trim()).toMatch(GRID_EMPTY_VALUE_TEXT_REGEX);
    expect(malformedCell.textContent?.trim()).toMatch(
      REPOSITORY_MALFORMED_TEXT_REGEX
    );
    expect(absentCell.textContent).not.toEqual(malformedCell.textContent);
    expect(malformedCell.textContent).toContain(
      SESSION_REPOSITORY_MALFORMED_TOOLTIP
    );
  });

  it("gives an absent repository the SAME glyph the Branch column uses for the same condition", () => {
    const noRepoNoBranch = createAgentSessionListItemFixture({
      id: "no-repo-no-branch",
      name: "No repo no branch",
      repositoryFullName: null,
      repo: null,
      branch: null,
    });
    renderWithFlags(
      <SyncedSessionsTable
        getSessionHref={(item) => `/sessions/${item.id}`}
        items={[noRepoNoBranch]}
      />
    );

    const repoCell = getRepoCellForSessionName("No repo no branch");
    const branchCell = getGridCellForSessionName(
      "No repo no branch",
      "Linked branches"
    );
    expect(repoCell.textContent?.trim()).toEqual(
      branchCell.textContent?.trim()
    );
  });
});

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
