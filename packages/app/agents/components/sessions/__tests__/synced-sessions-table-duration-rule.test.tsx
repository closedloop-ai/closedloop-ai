import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SyncedSessionsTable } from "../synced-sessions-table";
import {
  getGridCellForSessionName,
  renderWithFlags,
} from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const DURATION_COLUMN_LABEL = "Duration";
const EM_DASH_REGEX = /^—$/;

const inflatedCompletedItem = createAgentSessionListItemFixture({
  id: "inflated-completed",
  name: "Inflated completed",
  status: SESSION_STATUS.INACTIVE,
  startedAt: new Date("2026-07-28T14:58:31.028Z"),
  endedAt: new Date("2026-07-29T22:02:53.365Z"),
  lastActivityAt: new Date("2026-08-04T17:28:37.425Z"),
  wallClock: "170h 30m",
});

const unmeasurableItem = createAgentSessionListItemFixture({
  id: "unmeasurable",
  name: "Unmeasurable",
  status: SESSION_STATUS.INACTIVE,
  startedAt: new Date("2026-06-10T10:00:00.000Z"),
  endedAt: null,
  lastActivityAt: new Date("2026-06-10T10:00:00.000Z"),
  wallClock: null,
});

function renderDurationColumn(
  items: Parameters<typeof SyncedSessionsTable>[0]["items"]
) {
  renderWithFlags(
    <SyncedSessionsTable
      getSessionHref={(item) => `/sessions/${item.id}`}
      items={items}
      visibleColumns={new Set(["name", "duration"])}
    />,
    []
  );
}

const runningItem = createAgentSessionListItemFixture({
  id: "running",
  name: "Running",
  status: SESSION_STATUS.ACTIVE,
  startedAt: new Date("2026-06-10T10:00:00.000Z"),
  endedAt: null,
  lastActivityAt: new Date("2026-06-10T10:00:00.000Z"),
  wallClock: null,
});

afterEach(() => {
  vi.useRealTimers();
});

function durationCellText(sessionName: string): string {
  return (
    getGridCellForSessionName(
      sessionName,
      DURATION_COLUMN_LABEL
    ).textContent?.trim() ?? ""
  );
}

describe("SyncedSessionsTable Duration cell — ISS-5131 wall-time rule", () => {
  it("measures a terminal row start -> endedAt, ignoring a later lastActivityAt and the collector wallClock", () => {
    renderDurationColumn([inflatedCompletedItem]);

    expect(durationCellText("Inflated completed")).toBe("31h 4m");
    expect(durationCellText("Inflated completed")).not.toBe("170h 30m");
  });

  it("renders the no-data dash for a terminal row with no end instant", () => {
    renderDurationColumn([unmeasurableItem]);

    expect(durationCellText("Unmeasurable")).toMatch(EM_DASH_REGEX);
  });

  it("does not render two different claims identically", () => {
    renderDurationColumn([inflatedCompletedItem, unmeasurableItem]);

    expect(durationCellText("Inflated completed")).not.toBe(
      durationCellText("Unmeasurable")
    );
  });
});

describe("SyncedSessionsTable Duration cell — the running measure advances (#4409)", () => {
  it("re-reads the clock on the shared tick with every flag OFF", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T12:00:00.000Z"));
    renderDurationColumn([runningItem]);
    expect(durationCellText("Running")).toBe("2h 0m");

    act(() => {
      vi.advanceTimersByTime(SESSION_DURATION_TICK_MS * 2);
    });
    expect(durationCellText("Running")).toBe("2h 1m");
  });
});
