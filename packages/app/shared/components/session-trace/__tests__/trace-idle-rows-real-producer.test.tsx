import type { TurnItem } from "@repo/api/src/types/agent-session";
import {
  IdleConcept,
  idleConceptLabel,
} from "@repo/api/src/types/idle-concepts";
import { withProviders } from "@repo/app/agents/components/detail/__tests__/agent-session-detail-view.test-helpers";
import { mergedTraceToSessionTraceItems } from "@repo/app/shared/lib/sessions-timeline/merged-trace-adapter";
import {
  buildMergedTrace,
  MERGED_TRACE_IDLE_THRESHOLD_MS,
  type MergedTraceSessionInput,
} from "@repo/lib/branches/merged-trace";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionTrace } from "../trace";
import { formatIdleRowLabel } from "../trace-idle-row";

const IDLE_GAP_MS = 5 * 60_000;
const SUB_THRESHOLD_GAP_MS = 30_000;
const SESSION_START_MS = Date.UTC(2026, 7, 31, 9, 0, 0);

const IDLE_ROW_TEXT = "Idle gap · 5m";
const ANY_IDLE_ROW = (content: string) =>
  content.includes(idleConceptLabel(IdleConcept.TraceGap));

const FIRST_PROMPT = "Open the branch";
const SECOND_PROMPT = "Now ship it";

const TOOL_RUN_MS = 10 * 60_000;
const TOOL_RUN_PAUSE_MS = 6 * 60_000;
const TOOL_RUN_SUMMARY = "12 migration tools";
const TOOL_RUN_IDLE_ROW_TEXT = "Idle gap · 6m";
const TOOL_RUN_UNCORRECTED_ROW_TEXT = formatIdleRowLabel(
  TOOL_RUN_MS + TOOL_RUN_PAUSE_MS
);

describe("session trace idle rows — real producer chain (ISS-8652)", () => {
  it("renders a gap that buildMergedTrace itself judged idle, flag on", () => {
    render(
      withProviders(<SessionTrace items={realTraceItems(IDLE_GAP_MS)} />, [])
    );

    expect(screen.getByText(FIRST_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(SECOND_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(IDLE_ROW_TEXT)).toBeInTheDocument();
  });

  it("renders no idle row when the real gap is under the threshold, flag on", () => {
    expect(SUB_THRESHOLD_GAP_MS).toBeLessThan(MERGED_TRACE_IDLE_THRESHOLD_MS);

    render(
      withProviders(
        <SessionTrace items={realTraceItems(SUB_THRESHOLD_GAP_MS)} />,
        []
      )
    );

    expect(screen.getByText(FIRST_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(SECOND_PROMPT)).toBeInTheDocument();
    expect(screen.queryByText(ANY_IDLE_ROW)).toBeNull();
  });

  it("carries the producer's gap to the turn item in milliseconds", () => {
    const idle = realTraceItems(IDLE_GAP_MS).filter(
      (item) => item.type === "idle"
    );

    expect(idle).toHaveLength(1);
    expect(idle[0]).toEqual({ type: "idle", gap: IDLE_GAP_MS });
  });

  it("renders the pause after a tool run, not the span the run occupied", () => {
    render(withProviders(<SessionTrace items={toolRunTraceItems()} />, []));

    expect(screen.getByText(FIRST_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(TOOL_RUN_SUMMARY)).toBeInTheDocument();
    expect(screen.getByText(SECOND_PROMPT)).toBeInTheDocument();
    expect(screen.getByText(TOOL_RUN_IDLE_ROW_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(TOOL_RUN_UNCORRECTED_ROW_TEXT)).toBeNull();
  });
});

function toolRunTraceItems() {
  const toolStartMs = SESSION_START_MS + 1000;
  const toolEndMs = toolStartMs + TOOL_RUN_MS;
  const sessions: MergedTraceSessionInput[] = [
    {
      sessionId: "session-a",
      startedAt: new Date(SESSION_START_MS).toISOString(),
      actorName: "Claude",
      harness: "claude-code",
      turnItems: [
        promptTurn(SESSION_START_MS, FIRST_PROMPT),
        toolsTurn(toolStartMs, toolEndMs),
        promptTurn(toolEndMs + TOOL_RUN_PAUSE_MS, SECOND_PROMPT),
      ],
    },
  ];
  return mergedTraceToSessionTraceItems(buildMergedTrace(sessions));
}

function toolsTurn(atMs: number, endMs: number): TurnItem {
  return {
    type: "tools",
    _row: 1,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    endMs,
    cum: 0,
    actor: promptActor(),
    summary: TOOL_RUN_SUMMARY,
    items: [{ label: "bash", detail: "pnpm migrate", err: false }],
    hasFail: false,
    failN: 0,
    cats: { bash: 1 },
  };
}

function promptActor() {
  return {
    name: "Operator",
    sessionId: "session-a",
    human: "Operator",
    color: "",
    harness: "claude-code",
  };
}

function realTraceItems(gapMs: number) {
  const sessions: MergedTraceSessionInput[] = [
    {
      sessionId: "session-a",
      startedAt: new Date(SESSION_START_MS).toISOString(),
      actorName: "Claude",
      harness: "claude-code",
      turnItems: [
        promptTurn(SESSION_START_MS + 1000, FIRST_PROMPT),
        promptTurn(SESSION_START_MS + 1000 + gapMs, SECOND_PROMPT),
      ],
    },
  ];
  return mergedTraceToSessionTraceItems(buildMergedTrace(sessions));
}

function promptTurn(atMs: number, text: string): TurnItem {
  return {
    type: "prompt",
    _row: 0,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    cum: 0,
    actor: promptActor(),
    text,
  };
}
