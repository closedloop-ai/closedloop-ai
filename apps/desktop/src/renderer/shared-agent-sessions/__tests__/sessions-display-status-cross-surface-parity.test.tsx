import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SyncedSessionsTable } from "@repo/app/agents/components/sessions/synced-sessions-table";
import { createDateReviver } from "@repo/app/shared/api/revive-with-dates";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncedAgentSession } from "../../../main/agent-sync/agent-session-sync-contract.js";
import { mapListItem } from "../../../main/session/shared-agent-sessions-api.js";

const FIXED_NOW = new Date("2026-06-11T12:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const SILENT_FOR_MS = 30 * HOUR_MS;
const RAN_FOR_MS = 33 * HOUR_MS;
const STARTED_AT = new Date(FIXED_NOW.getTime() - RAN_FOR_MS).toISOString();
const LAST_ACTIVITY_AT = new Date(
  FIXED_NOW.getTime() - SILENT_FOR_MS
).toISOString();
const AWAITING_SINCE = LAST_ACTIVITY_AT;
const MALFORMED_INSTANT = "13 o'clock";
const WAITING_ROW_NAME = "Blocked on a human";
const MALFORMED_ROW_NAME = "Corrupt awaiting instant";
const SESSIONS_REQUEST_PATH = "/agent-sessions";
const STATUS_COLUMN_ID = "status";
const DURATION_COLUMN_ID = "duration";
const VISIBLE_COLUMNS = new Set(["name", STATUS_COLUMN_ID, DURATION_COLUMN_ID]);

type StoredSession = {
  externalSessionId: string;
  name: string;
  status: string;
  startedAt: string;
  lastActivityAt: string;
  awaitingInputSince: string | null;
};

function storedSession(
  name: string,
  awaitingInputSince: string | null
): StoredSession {
  return {
    awaitingInputSince,
    externalSessionId: name,
    lastActivityAt: LAST_ACTIVITY_AT,
    name,
    startedAt: STARTED_AT,
    status: SESSION_STATUS.ACTIVE,
  };
}

function desktopRow(stored: StoredSession): AgentSessionListItem {
  return mapListItem({
    agents: [],
    events: [],
    externalSessionId: stored.externalSessionId,
    name: stored.name,
    startedAt: stored.startedAt,
    status: stored.status,
    tokenUsageByModel: [],
    updatedAt: stored.lastActivityAt,
    lastActivityAt: stored.lastActivityAt,
    awaitingInputSince: stored.awaitingInputSince,
  } as unknown as SyncedAgentSession);
}

function webRow(stored: StoredSession): AgentSessionListItem {
  const wire = {
    ...desktopRow(stored),
    awaitingInputSince: stored.awaitingInputSince,
    endedAt: null,
    lastActivityAt: stored.lastActivityAt,
    startedAt: stored.startedAt,
    status: stored.status,
  };
  return JSON.parse(
    JSON.stringify(wire),
    createDateReviver(SESSIONS_REQUEST_PATH)
  ) as AgentSessionListItem;
}

function renderBothSurfaces(stored: StoredSession) {
  return render(
    <>
      <div data-testid="desktop-surface">
        <SyncedSessionsTable
          getSessionHref={(item) => `/sessions/${item.id}`}
          items={[desktopRow(stored)]}
          visibleColumns={VISIBLE_COLUMNS}
        />
      </div>
      <div data-testid="web-surface">
        <SyncedSessionsTable
          getSessionHref={(item) => `/sessions/${item.id}`}
          items={[webRow(stored)]}
          visibleColumns={VISIBLE_COLUMNS}
        />
      </div>
    </>,
    { wrapper: AppCoreStoryProviders }
  );
}

function cellText(surfaceTestId: string, columnId: string): string {
  const surface = screen.getByTestId(surfaceTestId);
  const cell = surface.querySelector(
    `[role="cell"][data-column-id="${columnId}"]`
  );
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`No "${columnId}" data cell on ${surfaceTestId}`);
  }
  return cell.textContent?.trim() ?? "";
}

function surfaceReadings(surfaceTestId: string) {
  return {
    duration: cellText(surfaceTestId, DURATION_COLUMN_ID),
    status: cellText(surfaceTestId, STATUS_COLUMN_ID),
  };
}

describe("Sessions display status — desktop producer vs web payload (ISS-6714)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("agrees on a long-silent active row that is blocked on a human", () => {
    renderBothSurfaces(storedSession(WAITING_ROW_NAME, AWAITING_SINCE));

    const desktop = surfaceReadings("desktop-surface");

    expect(desktop).toEqual(surfaceReadings("web-surface"));
    expect(desktop.status).not.toBe("");
    expect(desktop.duration).not.toBe("");
  });

  it("agrees when the two producers represent a corrupt awaiting-input instant differently", () => {
    renderBothSurfaces(storedSession(MALFORMED_ROW_NAME, MALFORMED_INSTANT));

    const desktop = surfaceReadings("desktop-surface");

    expect(desktop).toEqual(surfaceReadings("web-surface"));
    expect(desktop.status).not.toBe("");
    expect(desktop.duration).not.toBe("");
  });
});
