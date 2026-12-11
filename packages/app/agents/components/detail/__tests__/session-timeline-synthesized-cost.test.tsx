import type {
  ActivityBucket,
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  TIMELINE_SYNTHESIZED_COST_LEGEND,
  TIMELINE_SYNTHESIZED_COST_TOOLTIP,
  TIMELINE_SYNTHESIZED_IDLE_TOOLTIP,
} from "../activity-bucket-rendering";
import {
  createAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const STARTED_AT = "2026-06-10T12:00:00.000Z";
const ENDED_AT = "2026-06-10T12:20:00.000Z";

const ACTOR = {
  color: "var(--primary)",
  harness: "codex",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-iss-5566",
};

const ANY_MONEY_RE = /\$\d/;
const ANY_BUCKET_NAME_RE = /activity bucket/i;
const MEASURED_EVENT_COUNT_RE = /events/;
const NO_ACTIVITY_RECORDED_COPY = "No activity recorded for this session.";
const NO_TOKENS_BILLED_COPY =
  "Agent asleep | scheduled wake-up | no tokens billed";
const SYNTHESIZED_FLAGS = [SESSION_TIMELINE_SYNTHESIZED_COST_FEATURE_FLAG_KEY];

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

function transcriptRows(): TurnItem[] {
  return [
    promptRow(0, "2026-06-10T12:01:00.000Z"),
    toolsRow(1, "2026-06-10T12:06:00.000Z"),
    toolsRow(2, "2026-06-10T12:11:00.000Z"),
    promptRow(3, "2026-06-10T12:16:00.000Z"),
  ];
}

function untimedRows(): TurnItem[] {
  return [
    { actor: ACTOR, cum: 0, text: "opening", type: "prompt" } as TurnItem,
    { actor: ACTOR, cum: 0, text: "middle", type: "prompt" } as TurnItem,
    { actor: ACTOR, cum: 0, text: "closing", type: "prompt" } as TurnItem,
  ];
}

function sparseRows(): TurnItem[] {
  return [
    promptRow(0, "2026-06-10T12:00:30.000Z"),
    toolsRow(1, "2026-06-10T12:01:00.000Z"),
    promptRow(2, "2026-06-10T12:18:30.000Z"),
    toolsRow(3, "2026-06-10T12:19:00.000Z"),
  ];
}

function measuredBuckets(): ActivityBucket[] {
  return [
    {
      byModel: { "gpt-5.5": { cCache: 0.4, cIn: 1.1, cOut: 0.6 } },
      cCache: 0.4,
      cIn: 1.1,
      cOut: 0.6,
      key: "measured-0",
      label: "0m",
      tl0: 0,
      toolStart: 1,
      total: 2,
    },
    {
      byModel: { "gpt-5.5": { cCache: 0.3, cIn: 1.7, cOut: 0.72 } },
      cCache: 0.3,
      cIn: 1.7,
      cOut: 0.72,
      key: "measured-1",
      label: "10m",
      tl0: 2,
      toolStart: 1,
      total: 2,
    },
  ];
}

function baseSession(overrides: Partial<AgentSessionDetail> = {}) {
  return createAgentSessionDetailFixture({
    endedAt: new Date(ENDED_AT),
    estimatedCost: 4.82,
    markers: [],
    name: "Synthesized cost session",
    startedAt: new Date(STARTED_AT),
    turnItems: transcriptRows(),
    ...overrides,
  });
}

function synthesizedSession(): AgentSessionDetail {
  return baseSession({ activityBuckets: [] });
}

function floorPricedSession(): AgentSessionDetail {
  return baseSession({ activityBuckets: [], estimatedCost: 0 });
}

function measuredSession(): AgentSessionDetail {
  return baseSession({
    activityBuckets: withProducerBinBounds(measuredBuckets(), {
      endMs: Date.parse(ENDED_AT),
      startMs: Date.parse(STARTED_AT),
    }),
  });
}

function renderDetail(session: AgentSessionDetail, enabledFlags: string[]) {
  render(
    <AppCoreStoryProviders enabledFlags={enabledFlags}>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />
    </AppCoreStoryProviders>
  );
}

function timelineBars(): HTMLElement[] {
  return screen.getAllByRole("button", { name: ANY_BUCKET_NAME_RE });
}

function firstStackedBar(): HTMLElement {
  const bar = timelineBars().find(
    (candidate) => candidate.querySelector("i") != null
  );
  if (!bar) {
    throw new Error("the strip rendered no bar carrying a cost stack");
  }
  return bar;
}

async function hoveredReadout(): Promise<HTMLElement> {
  return await waitFor(() => {
    const readout = document.querySelector<HTMLElement>(".sd3-tip");
    if (!readout) {
      throw new Error("Expected the bucket tooltip");
    }
    return readout;
  });
}

describe("Session Timeline, session with no persisted activityBuckets (ISS-5566)", () => {
  it("prints no manufactured dollar figure on the strip, and says why", () => {
    renderDetail(synthesizedSession(), SYNTHESIZED_FLAGS);

    const bars = timelineBars();
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar.textContent ?? "").not.toMatch(ANY_MONEY_RE);
      expect(bar.querySelector(".cb-cache")).toBeNull();
      expect(bar.querySelector(".cb-out")).toBeNull();
      expect(bar.querySelector(".cb-in")).toBeNull();
    }

    expect(
      screen.getByText(TIMELINE_SYNTHESIZED_COST_LEGEND)
    ).toBeInTheDocument();
  });

  it("drops the per-model dollar table from the hover readout", async () => {
    const user = userEvent.setup();
    renderDetail(synthesizedSession(), SYNTHESIZED_FLAGS);

    const bar = timelineBars()[0];
    await user.hover(bar);

    const tooltip = await screen.findByText(TIMELINE_SYNTHESIZED_COST_TOOLTIP);
    const readout = tooltip.closest<HTMLElement>(".sd3-tip");
    if (!readout) {
      throw new Error("Expected the bucket tooltip");
    }
    expect(readout.querySelector(".sd3-tip-tbl")).toBeNull();
    expect(readout.textContent ?? "").not.toMatch(ANY_MONEY_RE);
    expect(within(readout).getByText(MEASURED_EVENT_COUNT_RE)).toBeVisible();
  });

  it("keeps the bars, because their heights are honest relative activity", () => {
    renderDetail(synthesizedSession(), SYNTHESIZED_FLAGS);

    const heights = timelineBars().map((bar) => bar.style.height);
    expect(heights.length).toBeGreaterThan(1);
    expect(new Set(heights).size).toBeGreaterThan(1);
  });
});

describe("Session Timeline, session WITH persisted activityBuckets (ISS-5566)", () => {
  it("still shows its measured dollars while the flag is on", async () => {
    const user = userEvent.setup();
    renderDetail(measuredSession(), SYNTHESIZED_FLAGS);

    expect(screen.queryByText(TIMELINE_SYNTHESIZED_COST_LEGEND)).toBeNull();

    const bar = firstStackedBar();

    await user.hover(bar);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Input")).toBeVisible();
    expect(table.textContent ?? "").toMatch(ANY_MONEY_RE);
  });
});

describe("Session Timeline, other synthesis branches (ISS-5566)", () => {
  it("withholds cost on the even-bucket fallback too, not just the timed path", () => {
    renderDetail(
      baseSession({ activityBuckets: [], turnItems: untimedRows() }),
      SYNTHESIZED_FLAGS
    );

    const bars = timelineBars();
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar.textContent ?? "").not.toMatch(ANY_MONEY_RE);
      expect(bar.querySelector(".cb-cache")).toBeNull();
    }
    expect(
      screen.getByText(TIMELINE_SYNTHESIZED_COST_LEGEND)
    ).toBeInTheDocument();
  });

  it("captions nothing when there is no transcript to synthesize from", () => {
    renderDetail(
      baseSession({ activityBuckets: [], turnItems: [] }),
      SYNTHESIZED_FLAGS
    );

    expect(screen.queryByText(TIMELINE_SYNTHESIZED_COST_LEGEND)).toBeNull();
    expect(screen.getByText(NO_ACTIVITY_RECORDED_COPY)).toBeInTheDocument();
  });

  it("keeps a zero-activity bucket saying so, rather than 'cost not recorded'", async () => {
    const user = userEvent.setup();
    renderDetail(
      baseSession({ activityBuckets: [], turnItems: sparseRows() }),
      SYNTHESIZED_FLAGS
    );

    const idleBar = timelineBars().find(
      (bar) =>
        bar.classList.contains("idle") || bar.classList.contains("cb-gap")
    );
    if (!idleBar) {
      throw new Error(
        "Expected at least one zero-cost bucket in a sparse strip"
      );
    }
    expect(idleBar.classList.contains("synthesized")).toBe(false);

    await user.hover(idleBar);
    expect(
      await screen.findByText(TIMELINE_SYNTHESIZED_IDLE_TOOLTIP)
    ).toBeInTheDocument();
    expect(screen.queryByText(NO_TOKENS_BILLED_COPY)).toBeNull();
  });
});

describe("Session Timeline synthesized-cost caption, cross-adapter pin", () => {
  it("matches the literal the Electron e2e spec asserts against", () => {
    expect(TIMELINE_SYNTHESIZED_COST_LEGEND).toBe(
      "Cost over time wasn't recorded for this session; taller bars saw more activity."
    );
  });
});

describe("Session Timeline synthesized-cost disclosure, flag off (ISS-4779)", () => {
  it("leaves the synthesized strip exactly as it renders today", () => {
    renderDetail(synthesizedSession(), []);

    expect(screen.queryByText(TIMELINE_SYNTHESIZED_COST_LEGEND)).toBeNull();
    const bars = timelineBars();
    expect(bars.length).toBeGreaterThan(0);
    expect(firstStackedBar()).toBeInTheDocument();
  });
});

describe("Session Timeline floor-priced strip, flag off (ISS-5632)", () => {
  it("publishes no cost in the hover card, matching the rail beside it", async () => {
    const user = userEvent.setup();
    renderDetail(floorPricedSession(), []);

    const bars = timelineBars();
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar.textContent ?? "").not.toMatch(ANY_MONEY_RE);
      expect(bar.getAttribute("aria-label") ?? "").not.toMatch(ANY_MONEY_RE);
    }

    const pricedBar = bars.find(
      (bar) => Number.parseFloat(bar.style.height) > 0
    );
    if (!pricedBar) {
      throw new Error("Expected a weighted bucket on a floor-priced strip");
    }
    await user.hover(pricedBar);

    const readout = await hoveredReadout();
    expect(readout.textContent ?? "").not.toMatch(ANY_MONEY_RE);
    const groupedRows = within(readout).getAllByRole("row").slice(1);
    expect(groupedRows.length).toBeGreaterThan(0);
    for (const row of groupedRows) {
      expect(row.querySelector("i")).not.toBeNull();
      expect((row.textContent ?? "").trim()).not.toBe("");
      expect(within(row).getAllByRole("cell")).toHaveLength(1);
    }
    expect(within(readout).getAllByRole("columnheader")).toHaveLength(1);
    expect(within(readout).getByText(MEASURED_EVENT_COUNT_RE)).toBeVisible();
  });

  it("keeps the colour key on the ordinal strip, which paints the fixed cut", async () => {
    const user = userEvent.setup();
    renderDetail(
      baseSession({
        activityBuckets: [],
        estimatedCost: 0,
        turnItems: untimedRows(),
      }),
      []
    );

    const pricedBar = timelineBars().find(
      (bar) => bar.querySelector(".cb-cache") != null
    );
    if (!pricedBar) {
      throw new Error(
        "Expected the fixed three-colour stack on an ordinal strip"
      );
    }
    expect(pricedBar.querySelector(".cb-out")).not.toBeNull();
    expect(pricedBar.querySelector(".cb-in")).not.toBeNull();
    expect(pricedBar.getAttribute("aria-label") ?? "").not.toContain(",");

    await user.hover(pricedBar);
    const readout = await hoveredReadout();

    expect(
      within(readout)
        .getAllByRole("columnheader")
        .map((header) => header.textContent)
    ).toEqual(["model", "cache", "out", "in"]);
    for (const swatch of [".cb-cache", ".cb-out", ".cb-in"]) {
      expect(readout.querySelector(swatch)).not.toBeNull();
    }

    expect(readout.textContent ?? "").not.toMatch(ANY_MONEY_RE);
    const modelRows = within(readout).getAllByRole("row").slice(1);
    expect(modelRows.length).toBeGreaterThan(0);
    for (const row of modelRows) {
      expect(within(row).getAllByRole("cell")).toHaveLength(1);
    }
    expect(within(readout).getByText(MEASURED_EVENT_COUNT_RE)).toBeVisible();
  });

  it("renders no header over an idle column, which paints no cut at all", async () => {
    const user = userEvent.setup();
    renderDetail(
      baseSession({
        activityBuckets: [],
        estimatedCost: 0,
        turnItems: sparseRows(),
      }),
      []
    );

    const idleBar = timelineBars().find(
      (bar) => Number.parseFloat(bar.style.height) === 0
    );
    if (!idleBar) {
      throw new Error("Expected an unweighted bucket on a sparse strip");
    }
    await user.hover(idleBar);

    const readout = await hoveredReadout();
    expect(readout.querySelector(".sd3-tip-tbl")).toBeNull();
    expect(within(readout).getByText(MEASURED_EVENT_COUNT_RE)).toBeVisible();
  });

  it("adds no disclosure copy while the flag is off", async () => {
    const user = userEvent.setup();
    renderDetail(floorPricedSession(), []);

    expect(screen.queryByText(TIMELINE_SYNTHESIZED_COST_LEGEND)).toBeNull();

    await user.hover(timelineBars()[0]);
    await hoveredReadout();
    expect(screen.queryByText(TIMELINE_SYNTHESIZED_COST_TOOLTIP)).toBeNull();
    expect(screen.queryByText(TIMELINE_SYNTHESIZED_IDLE_TOOLTIP)).toBeNull();
    expect(screen.queryByText(NO_TOKENS_BILLED_COPY)).toBeNull();
  });

  it("names the painted cut in the accessible name while the stack is coloured", () => {
    renderDetail(floorPricedSession(), []);

    expect(
      timelineBars().some((bar) =>
        (bar.getAttribute("aria-label") ?? "").includes(",")
      )
    ).toBe(true);
  });

  it("stops naming the synthesized cut once the flag hatches the stack", () => {
    renderDetail(floorPricedSession(), SYNTHESIZED_FLAGS);

    const bars = timelineBars();
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      const name = bar.getAttribute("aria-label") ?? "";
      expect(name).toMatch(ANY_BUCKET_NAME_RE);
      expect(name).not.toContain(",");
    }
  });

  it("still prints the measured session's dollars with the flag off", async () => {
    const user = userEvent.setup();
    renderDetail(measuredSession(), []);

    await user.hover(firstStackedBar());
    const readout = await hoveredReadout();
    expect(within(readout).getByRole("table").textContent ?? "").toMatch(
      ANY_MONEY_RE
    );
  });
});
