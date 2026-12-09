import { withProviders } from "@repo/app/agents/components/detail/__tests__/agent-session-detail-view.test-helpers";
import { formatDurationMs } from "@repo/app/shared/lib/format-duration-ms";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionTrace } from "../trace";
import type { SessionTraceItem } from "../trace-groups";

const START_ISO = "2026-06-10T09:00:00.000Z";
const START_MS = Date.parse(START_ISO);
const HEALTHY_RUN_MS = 240_000;
const TOOL_SUMMARY = "3 migration tools";

const NANOSECOND_STAMP_AS_MS = START_MS * 1_000_000;

describe("a refused tool extent renders no duration rather than a fabricated one", () => {
  it("prints the duration of a run whose extent is trustworthy", () => {
    render(
      withProviders(
        <SessionTrace items={[toolsTurn(START_MS + HEALTHY_RUN_MS)]} />
      )
    );

    expect(screen.getByText(TOOL_SUMMARY)).toBeInTheDocument();
    expect(
      screen.getByText(formatDurationMs(HEALTHY_RUN_MS))
    ).toBeInTheDocument();
  });

  it("prints no duration for a run whose extent was refused", () => {
    render(
      withProviders(
        <SessionTrace items={[toolsTurn(NANOSECOND_STAMP_AS_MS)]} />
      )
    );

    expect(screen.getByText(TOOL_SUMMARY)).toBeInTheDocument();
    expect(
      screen.queryByText(formatDurationMs(NANOSECOND_STAMP_AS_MS - START_MS))
    ).not.toBeInTheDocument();
    expect(screen.queryByText(DURATION_PATTERN)).not.toBeInTheDocument();
  });
});

const DURATION_PATTERN = /^\d+m \d+s$|^\d+\.\d+s$/;

function toolsTurn(endMs: number): SessionTraceItem {
  return {
    type: "tools",
    _row: 0,
    t: START_ISO,
    tMs: START_MS,
    endMs,
    cum: 0,
    actor: {
      name: "gpt-5.5",
      sessionId: "corrupt-extent-session",
      human: null,
      color: "var(--primary)",
      harness: "codex",
    },
    summary: TOOL_SUMMARY,
    items: [{ label: "bash", detail: "pnpm migrate", err: false }],
    hasFail: false,
    failN: 0,
    cats: { bash: 1 },
  };
}
