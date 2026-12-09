import type {
  SyncedActivitySegmentRow,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import {
  SESSION_TIMELINE_AXIS_SPAN_PREFIX,
  SESSION_TIMELINE_AXIS_SPAN_TITLE,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const STARTED_AT = "2026-06-10T12:00:00.000Z";
const IMPLEMENT_END_AT = "2026-06-10T12:15:00.000Z";
const VALIDATE_END_AT = "2026-06-10T12:18:00.000Z";
const SESSION_END_AT = "2026-06-10T12:20:00.000Z";

const FULL_SPAN = "20m 0s";
const NON_IDLE_SPAN = "18m 0s";

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-iss-5137",
};

function promptRow(row: number, at: string): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    cum: 0,
    t: at,
    tMs: Date.parse(at),
    text: `turn ${row}`,
    type: "prompt",
  };
}

function segmentRow(
  phase: string,
  startAt: string,
  endAt: string,
  confidence: number,
  evidenceLayers: string[]
): SyncedActivitySegmentRow {
  return {
    confidence,
    endMs: Date.parse(endAt),
    evidenceLayers,
    phase,
    startMs: Date.parse(startAt),
    version: 1,
  } as SyncedActivitySegmentRow;
}

const PHASE_TILING: SyncedActivitySegmentRow[] = [
  segmentRow("implement", STARTED_AT, IMPLEMENT_END_AT, 0.82, ["declared"]),
  segmentRow("validate", IMPLEMENT_END_AT, VALIDATE_END_AT, 0.61, [
    "structural",
  ]),
  segmentRow("idle", VALIDATE_END_AT, SESSION_END_AT, 1, []),
];

const idleTailSession = createAgentSessionDetailFixture({
  activityBuckets: [],
  activitySegmentRows: PHASE_TILING,
  endedAt: new Date(SESSION_END_AT),
  lastActivityAt: undefined,
  markers: [],
  span: null,
  startedAt: new Date(STARTED_AT),
  turnItems: [
    promptRow(0, STARTED_AT),
    promptRow(1, IMPLEMENT_END_AT),
    promptRow(2, VALIDATE_END_AT),
  ],
  updatedAt: new Date(VALIDATE_END_AT),
});

function renderDetail(): void {
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={idleTailSession}
      />
    </AppCoreStoryProviders>
  );
}

function readAxisTotalLabel(): string | null {
  return (
    document.querySelector(`[title="${SESSION_TIMELINE_AXIS_SPAN_TITLE}"]`)
      ?.textContent ?? null
  );
}

function axisTotal(value: string): string {
  return `${SESSION_TIMELINE_AXIS_SPAN_PREFIX} ${value}`;
}

describe("Session Timeline axis over a trailing idle segment (ISS-5137)", () => {
  it("states the whole calendar span, trailing idle included", () => {
    renderDetail();

    expect(screen.getByText("Session Timeline")).toBeInTheDocument();
    expect(readAxisTotalLabel()).toBe(axisTotal(FULL_SPAN));
    expect(readAxisTotalLabel()).not.toBe(axisTotal(NON_IDLE_SPAN));
  });
});
