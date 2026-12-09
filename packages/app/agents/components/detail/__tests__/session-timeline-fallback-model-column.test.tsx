import type {
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import {
  buildTimelineModelColors,
  buildTimelineStacks,
  TimelineStackGrouping,
  type TimelineStackSegment,
  UNKNOWN_MODEL_LABEL,
  UNKNOWN_OWNER_LABEL,
} from "@repo/app/agents/lib/session-timeline-stacks";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  type ActivityBucketStrip,
  buildActivityBuckets,
} from "../activity-bucket-synthesis";
import { ActivityBucketTooltip } from "../activity-bucket-tooltip";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const STARTED_AT = "2026-06-10T12:00:00.000Z";
const ENDED_AT = "2026-06-10T12:20:00.000Z";
const WINDOW = {
  endMs: Date.parse(ENDED_AT),
  startMs: Date.parse(STARTED_AT),
};

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-iss-5634",
};

const ANCHOR = { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0 };
const MODEL_COLUMN_HEADER = "model";
const ANY_BUCKET_NAME_RE = /activity bucket/i;

function toolsRow(row: number, at: string): TurnItem {
  return {
    _row: row,
    actor: ACTOR,
    cats: { tool: 1 },
    cum: 0,
    endMs: Date.parse(at) + 1000,
    failN: 0,
    hasFail: false,
    items: [{ detail: `call ${row}`, err: false, label: "rg" }],
    summary: `Ran 1 tool at turn ${row}`,
    t: at,
    tMs: Date.parse(at),
    type: "tools",
  };
}

function unresolvedModelSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: [],
    endedAt: new Date(ENDED_AT),
    estimatedCost: 4.82,
    markers: [],
    model: null,
    models: [],
    name: "Errored turn-one session",
    primaryModel: null,
    startedAt: new Date(STARTED_AT),
    tokenUsageByModel: [],
    turnItems: [
      toolsRow(0, "2026-06-10T12:01:00.000Z"),
      toolsRow(1, "2026-06-10T12:06:00.000Z"),
      toolsRow(2, "2026-06-10T12:11:00.000Z"),
    ],
  });
}

function fallbackStrip(): ActivityBucketStrip {
  return buildActivityBuckets(unresolvedModelSession(), [], WINDOW);
}

function firstPricedIndex(strip: ActivityBucketStrip): number {
  const index = strip.buckets.findIndex(
    (bucket) => bucket.cIn + bucket.cOut + bucket.cCache > 0
  );
  if (index < 0) {
    throw new Error("the fallback strip priced no bucket");
  }
  return index;
}

function modelStacks(strip: ActivityBucketStrip): TimelineStackSegment[][] {
  return buildTimelineStacks({
    buckets: strip.buckets,
    grouping: TimelineStackGrouping.Model,
    modelColors: buildTimelineModelColors(strip.buckets),
    ownerLabel: UNKNOWN_OWNER_LABEL,
  });
}

function unresolvedModelOrdinalSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    activityBuckets: [],
    endedAt: new Date(ENDED_AT),
    estimatedCost: 4.82,
    markers: [],
    model: null,
    models: [],
    name: "Errored turn-one session",
    primaryModel: null,
    startedAt: new Date(STARTED_AT),
    tokenUsageByModel: [],
    turnItems: [
      { actor: ACTOR, t: STARTED_AT, type: "sessionstart" },
      { gap: 90_000, type: "idle" },
      { gap: 120_000, type: "idle" },
      { text: "Session ended", type: "end" },
    ],
  });
}

describe("fallback strip model column, through the mounted session detail view", () => {
  it("prints the unknown label in the hover card's model cell", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={unresolvedModelOrdinalSession()}
        />
      </AppCoreStoryProviders>
    );

    const bars = screen.getAllByRole("button", { name: ANY_BUCKET_NAME_RE });
    const priced = bars.find((bar) => bar.querySelector("i") != null);
    if (!priced) {
      throw new Error("the mounted fallback strip priced no bucket");
    }
    await user.hover(priced);

    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: MODEL_COLUMN_HEADER })
    ).toBeVisible();
    const modelCell = within(table).getAllByRole("cell")[0];
    expect(modelCell).toHaveTextContent(UNKNOWN_MODEL_LABEL);
    expect(modelCell.textContent?.trim()).not.toBe(MODEL_COLUMN_HEADER);
  });
});

describe("fallback strip hover card, model column (ISS-5634)", () => {
  it("renders the fallback strip these cases are about", () => {
    expect(fallbackStrip().synthesized).toBe(true);
  });

  it("names the unknown instead of the placeholder word, ungrouped", () => {
    const strip = fallbackStrip();
    const index = firstPricedIndex(strip);
    render(
      <ActivityBucketTooltip
        anchor={ANCHOR}
        block={null}
        bucket={strip.buckets[index]}
      />
    );

    const table = screen.getByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: MODEL_COLUMN_HEADER })
    ).toBeVisible();

    const modelCell = within(table).getAllByRole("cell")[0];
    expect(modelCell).toHaveTextContent(UNKNOWN_MODEL_LABEL);
    expect(modelCell.textContent?.trim()).not.toBe(MODEL_COLUMN_HEADER);
  });

  it("names the unknown under the Model cut, and still paints one segment", () => {
    const strip = fallbackStrip();
    const index = firstPricedIndex(strip);
    const segments = modelStacks(strip)[index];

    expect(segments).toHaveLength(1);
    expect(segments[0].label).toBe(UNKNOWN_MODEL_LABEL);

    render(
      <ActivityBucketTooltip
        anchor={ANCHOR}
        block={null}
        bucket={strip.buckets[index]}
        grouping={TimelineStackGrouping.Model}
        segments={segments}
      />
    );

    const table = screen.getByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: MODEL_COLUMN_HEADER })
    ).toBeVisible();
    expect(within(table).getAllByRole("cell")[0]).toHaveTextContent(
      UNKNOWN_MODEL_LABEL
    );
  });
});
