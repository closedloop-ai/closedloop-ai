import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  foldToDisplayedSessionStatus,
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithFlags } from "../../sessions/__tests__/synced-sessions-table.test-helpers";
import { createAgentSessionListItemFixture } from "../../sessions/session-list-fixtures";
import { SyncedSessionsTable } from "../../sessions/synced-sessions-table";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { SessionShellDetails } from "../session-shell-details";
import { sessionDetailsValue } from "./session-details-test-helpers";

const SESSION_NAME = "Cross-surface duration parity";
const HOUR_MS = 60 * 60 * 1000;
const FIXED_NOW = new Date("2026-06-11T12:00:00.000Z");
const SILENT_FOR_MS = (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 6) * HOUR_MS;
const RAN_FOR_MS = 3 * HOUR_MS;
const ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ISS-5575 list and canonical Details report one Duration for one session", () => {
  it("keeps the same measured span for a long-silent active run", () => {
    renderBothSurfaces(activeRecordSilentFor(SILENT_FOR_MS));
    expect(listCellText("Status")).toContain(ACTIVE_LABEL);
    expect(detailDurationText()).toBe(listCellText("Duration"));
    expect(detailDurationText()).toBe("3h 0m");
  });

  it("keeps the same measured span for a live run", () => {
    renderBothSurfaces(activeRecordSilentFor(HOUR_MS));
    expect(listCellText("Status")).toContain(ACTIVE_LABEL);
    expect(detailDurationText()).toBe(listCellText("Duration"));
    expect(detailDurationText()).toBe("3h 0m");
  });

  it("keeps the running span for a silent awaiting-input run under ISS-10364", () => {
    renderBothSurfaces({
      ...activeRecordSilentFor(SILENT_FOR_MS),
      awaitingInputSince: new Date(FIXED_NOW.getTime() - SILENT_FOR_MS),
    });
    expect(listCellText("Status")).toContain(ACTIVE_LABEL);
    expect(detailDurationText()).toBe(listCellText("Duration"));
    expect(detailDurationText()).toBe("3h 0m");
  });
});

function activeRecordSilentFor(silentForMs: number) {
  return {
    awaitingInputSince: null,
    endedAt: null,
    lastActivityAt: new Date(FIXED_NOW.getTime() - silentForMs),
    startedAt: new Date(FIXED_NOW.getTime() - RAN_FOR_MS),
    status: SESSION_STATUS.ACTIVE,
  };
}

function renderBothSurfaces(
  record: Pick<
    AgentSessionDetail,
    "status" | "startedAt" | "endedAt" | "lastActivityAt" | "awaitingInputSince"
  >
) {
  return renderWithFlags(
    <>
      <SyncedSessionsTable
        getSessionHref={(session) => `/sessions/${session.id}`}
        items={[
          createAgentSessionListItemFixture({
            ...record,
            id: "ses-duration-parity",
            name: SESSION_NAME,
            wallClock: null,
          }),
        ]}
        visibleColumns={new Set(["name", "status", "duration"])}
      />
      <SessionShellDetails
        displayedStatus={foldToDisplayedSessionStatus(record.status)}
        session={createAgentSessionDetailFixture({
          ...record,
          id: "ses-duration-parity",
          name: SESSION_NAME,
        })}
      />
    </>
  );
}

function listCellText(label: string) {
  const table = within(screen.getByRole("table"));
  const index = table
    .getAllByRole("columnheader")
    .findIndex((header) => header.textContent?.trim() === label);
  const row = table
    .getByRole("link", { name: SESSION_NAME })
    .closest('[role="row"]');
  return row?.children[index]?.textContent?.trim() ?? "";
}

function detailDurationText() {
  const value = sessionDetailsValue("Duration").cloneNode(true) as HTMLElement;
  for (const note of value.querySelectorAll(".text-xs")) {
    note.remove();
  }
  return value.textContent?.trim() ?? "";
}
