import {
  SESSION_TIMELINE_AXIS_SPAN_PREFIX,
  SESSION_TIMELINE_AXIS_SPAN_TITLE,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createAgentSessionDetailFixture,
  createTurnItemsSpanning,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const AXIS_LABEL_SELECTOR = ".sd3-act-span";
const AXIS_ROW_SELECTOR = ".sd3-act-axis";

const RUNNING_STARTED_AT = "2026-06-10T10:00:00.000Z";
const RUNNING_LAST_ACTIVITY_AT = "2026-06-10T14:54:00.000Z";

function createRunningSessionFixture() {
  return createAgentSessionDetailFixture({
    startedAt: new Date(RUNNING_STARTED_AT),
    lastActivityAt: new Date(RUNNING_LAST_ACTIVITY_AT),
    endedAt: null,
    wallClock: "3h 33m",
    turnItems: createTurnItemsSpanning(
      RUNNING_STARTED_AT,
      RUNNING_LAST_ACTIVITY_AT
    ),
  });
}

function renderDetail(
  session: ReturnType<typeof createAgentSessionDetailFixture>
) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    )
  );
}

describe("session timeline axis caption", () => {
  it("ISS-4684: renders the axis total in the Activity-phases unit system (supersedes the FEA-2029 rounded-up-minutes label)", () => {
    const startedAt = "2026-06-10T12:00:00.000Z";
    const endedAt = "2026-06-10T12:05:05.000Z";
    renderDetail(
      createAgentSessionDetailFixture({
        startedAt: new Date(startedAt),
        lastActivityAt: new Date(endedAt),
        endedAt: new Date(endedAt),
        turnItems: createTurnItemsSpanning(startedAt, endedAt),
      })
    );

    const axisScale = document.querySelector<HTMLElement>(AXIS_LABEL_SELECTOR);
    expect(axisScale).toHaveTextContent("5m 5s");
    expect(axisScale).not.toHaveTextContent("6m");
    expect(axisScale).toHaveAttribute(
      "title",
      SESSION_TIMELINE_AXIS_SPAN_TITLE
    );
  });

  it("ISS-4675: names the axis total so it cannot read as a second, contradicting Duration", () => {
    renderDetail(createRunningSessionFixture());

    const axisScale = document.querySelector<HTMLElement>(AXIS_LABEL_SELECTOR);
    expect(axisScale).toHaveTextContent("4h 54m");
    expect(axisScale).toHaveTextContent(
      `${SESSION_TIMELINE_AXIS_SPAN_PREFIX} 4h 54m`
    );
    expect(axisScale).toHaveAttribute(
      "title",
      SESSION_TIMELINE_AXIS_SPAN_TITLE
    );
  });

  it("ISS-4675: puts the session's END instant on the right tick, not the span", () => {
    renderDetail(createRunningSessionFixture());

    const axisRow = document.querySelector<HTMLElement>(AXIS_ROW_SELECTOR);
    const slots = [...(axisRow?.children ?? [])];
    expect(slots).toHaveLength(3);
    expect(slots[1]).toHaveTextContent(SESSION_TIMELINE_AXIS_SPAN_PREFIX);
    expect(slots[2]?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    expect(slots[2]).not.toHaveTextContent(SESSION_TIMELINE_AXIS_SPAN_PREFIX);
  });
});
