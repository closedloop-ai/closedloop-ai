import type {
  ActivityBucket,
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const STARTED_AT = "2026-06-10T12:00:00.000Z";
const ENDED_AT = "2026-06-10T12:35:00.000Z";
const WINDOW = {
  endMs: Date.parse(ENDED_AT),
  startMs: Date.parse(STARTED_AT),
};

const PRODUCER_BIN_COUNT = 7;
const SCALE_CONTROL_NAME = "Timeline scale";
const GROUP_BY_CONTROL_NAME = /group by/i;
const ANY_BUCKET_NAME_RE = /activity bucket/i;

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-iss-8771",
};

function producerBins(): ActivityBucket[] {
  return Array.from({ length: PRODUCER_BIN_COUNT }, (_, index) => ({
    byModel: { "gpt-5.5": { cCache: 0.2, cIn: 0.9, cOut: 0.4 } },
    cCache: 0.2,
    cIn: 0.9,
    cOut: 0.4,
    key: `producer-${index}`,
    label: `bin ${index}`,
    tl0: index,
    toolStart: 1,
    total: 2,
  }));
}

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

function sessionWith(buckets: ActivityBucket[]): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: buckets,
    endedAt: new Date(ENDED_AT),
    estimatedCost: 3.85,
    markers: [],
    name: "Window contract session",
    span: {
      endMs: WINDOW.endMs,
      first: "0:00",
      last: "35:00",
      startMs: WINDOW.startMs,
    },
    startedAt: new Date(STARTED_AT),
    turnItems: [
      promptRow(0, "2026-06-10T12:01:00.000Z"),
      promptRow(1, "2026-06-10T12:20:00.000Z"),
      promptRow(2, "2026-06-10T12:33:00.000Z"),
    ],
  });
}

function renderDetail(session: AgentSessionDetail) {
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    </AppCoreStoryProviders>
  );
}

describe("Session Timeline when the 24-bucket projection cannot run", () => {
  it("draws the producer's own bars and offers no window controls", () => {
    renderDetail(sessionWith(producerBins()));

    expect(
      screen.getAllByRole("button", { name: ANY_BUCKET_NAME_RE })
    ).toHaveLength(PRODUCER_BIN_COUNT);
    expect(
      screen.queryByRole("radiogroup", { name: SCALE_CONTROL_NAME })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: GROUP_BY_CONTROL_NAME })
    ).not.toBeInTheDocument();
  });

  it("draws 24 bars and a live scale toggle once the bins carry bounds", () => {
    renderDetail(sessionWith(withProducerBinBounds(producerBins(), WINDOW)));

    expect(
      screen.getAllByRole("button", { name: ANY_BUCKET_NAME_RE })
    ).toHaveLength(24);
    expect(
      screen.getByRole("radiogroup", { name: SCALE_CONTROL_NAME })
    ).toBeVisible();
    expect(
      screen.getByRole("combobox", { name: GROUP_BY_CONTROL_NAME })
    ).toBeVisible();
  });
});
