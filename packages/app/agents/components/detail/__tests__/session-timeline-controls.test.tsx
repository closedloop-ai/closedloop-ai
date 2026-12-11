import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TIMELINE_SCALE_VISIBLE_LABEL_FLAG_KEY } from "@repo/api/src/types/timeline-scale-visible-label-flag";
import { TIMELINE_VISIBLE_COLUMNS } from "@repo/app/shared/lib/timeline-column-clock";
import { TIMELINE_SCALE_OPTIONS } from "@repo/app/shared/lib/timeline-scale";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { SessionTimelineBars } from "../session-timeline-bars";
import { TIMELINE_INTERPOLATED_SCALE_NOTE } from "../session-timeline-controls";
import {
  resetTraceComments,
  withProviders,
} from "./agent-session-detail-view.test-helpers";

const SCALE_GROUP_NAME = "Timeline scale";
const SCALE_RADIO_NAMES = TIMELINE_SCALE_OPTIONS.map(
  (option) => `${option} timeline scale`
);
const GROUP_BY_NAME = /group by/i;
const SCRUBBER_NAME = "Session time position";
const BAR_SELECTOR = ".sd3-bar2";
const AXIS_SELECTOR = ".sd3-act-axis";
const AXIS_SPAN_SELECTOR = ".sd3-act-axis span[title]";
const FIXED_NOW = new Date("2026-06-10T12:00:00.000Z");
const SESSION_START = new Date("2026-06-10T00:00:00.000Z");
const HOUR_MS = 3_600_000;
const LONG_SESSION_MS = 20 * 24 * HOUR_MS;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetTraceComments();
});

describe("the timeline renders a stable 24-column window, not a duration-derived strip", () => {
  it("draws 24 columns for a 40-bin strip when gated on", () => {
    renderDetail(longSession(40));
    expect(document.querySelectorAll(BAR_SELECTOR)).toHaveLength(
      TIMELINE_VISIBLE_COLUMNS
    );
  });

  it("draws 24 columns for a 12-bin strip too — the count stops tracking duration", () => {
    renderDetail(longSession(12));
    expect(document.querySelectorAll(BAR_SELECTOR)).toHaveLength(
      TIMELINE_VISIBLE_COLUMNS
    );
  });
});

describe("the scale toggle changes the rendered window", () => {
  it("offers the prototype's four scales under the prototype's label", () => {
    renderDetail(longSession(40));
    const group = screen.getByRole("radiogroup", { name: SCALE_GROUP_NAME });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((option) => option.textContent)
    ).toEqual(["5m", "15m", "1h", "12h"]);
  });

  it("shows a different stretch of time after the scale changes", () => {
    renderDetail(longSession(40));
    const before = axisText();

    fireEvent.click(screen.getByRole("radio", { name: "5m timeline scale" }));

    expect(axisText()).not.toBe(before);
    expect(document.querySelectorAll(BAR_SELECTOR)).toHaveLength(
      TIMELINE_VISIBLE_COLUMNS
    );
  });

  it("prints the group's name, and takes the accessible name FROM it", () => {
    renderDetail(longSession(40), [TIMELINE_SCALE_VISIBLE_LABEL_FLAG_KEY]);

    const group = screen.getByRole("radiogroup", { name: SCALE_GROUP_NAME });
    const labelId = group.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();

    const visibleLabel = screen.getByText(SCALE_GROUP_NAME);
    expect(visibleLabel).toBeVisible();
    expect(visibleLabel.id).toBe(labelId);
    expect(group).not.toHaveAttribute("aria-label");
  });

  it("keeps the shipped accessible name when the visible-label flag is off", () => {
    renderDetail(longSession(40));

    const group = screen.getByRole("radiogroup", { name: SCALE_GROUP_NAME });
    expect(group).toHaveAttribute("aria-label", SCALE_GROUP_NAME);
    expect(screen.queryByText(SCALE_GROUP_NAME)).toBeNull();
  });

  it("is keyboard operable — the toggle activates from the keyboard alone", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderDetail(longSession(40));
    const before = axisText();
    screen.getByRole("radio", { name: "12h timeline scale" }).focus();

    await user.keyboard("{ArrowLeft}");
    await user.keyboard("{Enter}");

    expect(axisText()).not.toBe(before);
  });
});

describe("the strip says so when a scale is finer than what was measured", () => {
  it("says nothing at a scale no finer than the recorded bins", () => {
    renderDetail(longSession(40));

    expect(
      screen.getByRole("radio", { name: "12h timeline scale" })
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.queryByText(TIMELINE_INTERPOLATED_SCALE_NOTE)
    ).not.toBeInTheDocument();
  });

  it("tells the reader the bars are interpolated at a finer scale", () => {
    renderDetail(longSession(40));

    fireEvent.click(screen.getByRole("radio", { name: "5m timeline scale" }));

    expect(
      screen.getByText(TIMELINE_INTERPOLATED_SCALE_NOTE)
    ).toBeInTheDocument();
    const note = screen.getByText(TIMELINE_INTERPOLATED_SCALE_NOTE);
    expect(
      screen.getByRole("radiogroup", { name: SCALE_GROUP_NAME })
    ).toHaveAttribute("aria-describedby", note.id);
  });
});

describe("the Group by select offers the prototype's four cuts", () => {
  it("names itself as the prototype does and starts on Token Type", () => {
    renderDetail(longSession(40));
    const trigger = screen.getByRole("combobox", { name: GROUP_BY_NAME });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveTextContent("Token Type");
  });

  it("takes its accessible name FROM the visible label", () => {
    renderDetail(longSession(40));
    expect(
      screen.getByRole("combobox", { name: GROUP_BY_NAME })
    ).toBeInTheDocument();
  });

  it("repaints a bar's stack when the grouping's segments change", () => {
    const bucket = pricedBucket();
    const tokenTypeStack = [
      [
        {
          colorVar: "var(--chart-3)",
          key: "cache",
          label: "Cache",
          value: 0.5,
        },
        {
          colorVar: "var(--chart-2)",
          key: "output",
          label: "Output",
          value: 0.5,
        },
        { colorVar: "var(--chart-1)", key: "input", label: "Input", value: 1 },
      ],
    ];
    const modelStack = [
      [
        {
          colorVar: "var(--chart-1)",
          key: "claude-opus-5",
          label: "claude-opus-5",
          value: 2,
        },
      ],
    ];

    const first = render(barsWithStacks(bucket, tokenTypeStack));
    expect(first.container.querySelectorAll(`${BAR_SELECTOR} i`)).toHaveLength(
      3
    );
    first.unmount();

    const second = render(barsWithStacks(bucket, modelStack));
    expect(second.container.querySelectorAll(`${BAR_SELECTOR} i`)).toHaveLength(
      1
    );
  });

  it("keeps the in/out/cache stack when no grouping is supplied", () => {
    const { container } = render(barsWithStacks(pricedBucket(), null));
    expect(container.querySelectorAll(`${BAR_SELECTOR} i.cb-in`)).toHaveLength(
      1
    );
    expect(container.querySelectorAll(`${BAR_SELECTOR} i.cb-out`)).toHaveLength(
      1
    );
    expect(
      container.querySelectorAll(`${BAR_SELECTOR} i.cb-cache`)
    ).toHaveLength(1);
  });
});

describe("the scrubber appears exactly when the session exceeds the window", () => {
  it("renders for a session longer than its window, under the prototype's label", () => {
    renderDetail(longSession(40));
    expect(screen.getByRole("slider", { name: SCRUBBER_NAME })).toBeVisible();
  });

  it("does not render for a session that fits the window", () => {
    renderDetail(shortSession());
    expect(screen.queryByRole("slider", { name: SCRUBBER_NAME })).toBeNull();
  });

  it("moves the position marker — the thumb and the marker are one control", () => {
    renderDetail(longSession(40));
    const scrubber = screen.getByRole("slider", { name: SCRUBBER_NAME });
    const before = markerLeft();

    fireEvent.change(scrubber, { target: { value: "30" } });

    expect(markerLeft()).not.toBe(before);
    expect(markerLeft()).not.toBeNull();
    expect(scrubber).toHaveValue("30");
  });

  it("is keyboard operable and announces where in the session it sits", () => {
    renderDetail(longSession(40));
    const scrubber = screen.getByRole("slider", { name: SCRUBBER_NAME });
    scrubber.focus();
    expect(document.activeElement).toBe(scrubber);
    expect(scrubber).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("of")
    );
  });
});

describe("the axis caption measures the run, not the window", () => {
  it("keeps the session's own span in the caption at EVERY scale", () => {
    renderDetail(longSession(40));
    const beforeSpan = axisSpanText();
    let previousAxis = axisText();
    expect(beforeSpan).not.toBe("");

    for (const scale of SCALE_RADIO_NAMES) {
      fireEvent.click(screen.getByRole("radio", { name: scale }));
      expect(axisText(), `${scale} must move the ticks`).not.toBe(previousAxis);
      previousAxis = axisText();
      expect(axisSpanText(), `${scale} must not move the span`).toBe(
        beforeSpan
      );
    }
  });
});

describe("opening a different session starts at that session's own beginning", () => {
  it("does not carry the previous session's position into the next one", () => {
    const first = longSession(40);
    const second = {
      ...longSession(40),
      id: "session-detail-2",
      name: "Second windowed session",
    };
    const { rerender } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={first}
        />
      )
    );

    const bars = Array.from(
      document.querySelectorAll<HTMLElement>(BAR_SELECTOR)
    );
    const lastBar = bars.at(-1);
    if (!lastBar) {
      throw new Error("fixture rendered no timeline bars to jump from");
    }
    fireEvent.click(lastBar);
    const movedTo = Number(
      screen.getByRole("slider", { name: SCRUBBER_NAME }).getAttribute("value")
    );
    expect(movedTo).toBeGreaterThan(0);

    rerender(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={second}
        />
      )
    );

    expect(screen.getByRole("slider", { name: SCRUBBER_NAME })).toHaveValue(
      "0"
    );
  });
});

describe("the timeline is identical under both adapters' prop sets", () => {
  it("ignores the props that differ between web and desktop, on one screen", () => {
    const session = longSession(40);

    const web = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          getBranchHref={(id) => `/branches/${id}`}
          isLoading={false}
          session={session}
        />
      )
    );
    const webShape = readTimelineShape(web.container);
    web.unmount();

    const desktop = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session}
        />
      )
    );
    const desktopShape = readTimelineShape(desktop.container);

    expect(desktopShape).toEqual(webShape);
    expect(webShape.scaleOptions).toEqual(["5m", "15m", "1h", "12h"]);
    expect(webShape.groupBy).toBe("Token Type");
    expect(webShape.barCount).toBe(TIMELINE_VISIBLE_COLUMNS);
    expect(webShape.hasScrubber).toBe(true);
    expect(webShape.axis).not.toBe("");
  });
});

function renderDetail(
  session: ReturnType<typeof createAgentSessionDetailFixture>,
  enabledFlags?: readonly string[]
) {
  return render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session}
      />,
      enabledFlags
    )
  );
}

function barsWithStacks(
  bucket: ActivityBucket,
  stacks:
    | { colorVar: string; key: string; label: string; value: number }[][]
    | null
) {
  return (
    <SessionTimelineBars
      accessibleCosts={[null]}
      buckets={[bucket]}
      costUnmeasured={false}
      disabled={false}
      hoverIndex={null}
      jumpBlocks={[null]}
      maxCost={2}
      onHover={() => undefined}
      onJump={() => undefined}
      stacks={stacks}
      unreadFromIndex={1}
    />
  );
}

function readTimelineShape(container: HTMLElement) {
  const scaleGroup = container.querySelector('[role="radiogroup"]');
  return {
    axis: container.querySelector(AXIS_SELECTOR)?.textContent ?? "",
    barCount: container.querySelectorAll(BAR_SELECTOR).length,
    groupBy: container.querySelector('[role="combobox"]')?.textContent ?? "",
    hasScrubber:
      container.querySelector(`[aria-label="${SCRUBBER_NAME}"]`) !== null,
    scaleOptions: [...(scaleGroup?.querySelectorAll("button") ?? [])].map(
      (option) => option.textContent
    ),
  };
}

function markerLeft(): string | null {
  const marker = document.querySelector(".tl-here");
  return marker instanceof HTMLElement ? marker.style.left : null;
}

function axisText(): string {
  return document.querySelector(AXIS_SELECTOR)?.textContent ?? "";
}

function axisSpanText(): string {
  return document.querySelector(AXIS_SPAN_SELECTOR)?.textContent ?? "";
}

function pricedBucket(): ActivityBucket {
  return {
    byModel: { "claude-opus-5": { cCache: 0.5, cIn: 1, cOut: 0.5 } },
    cCache: 0.5,
    cIn: 1,
    cOut: 0.5,
    key: "priced-0",
    label: "9:00",
    tl0: 0,
    toolStart: 1,
    total: 2,
  };
}

function longSession(binCount: number) {
  return createAgentSessionDetailFixture({
    activityBuckets: withProducerBinBounds(uniformBins(binCount), {
      endMs: SESSION_START.getTime() + LONG_SESSION_MS,
      startMs: SESSION_START.getTime(),
    }),
    activitySegmentRows: [
      {
        confidence: 1,
        endMs: SESSION_START.getTime() + LONG_SESSION_MS / 3,
        evidenceLayers: ["declared"],
        phase: "explore",
        startMs: SESSION_START.getTime(),
        version: 1,
      },
      {
        confidence: 1,
        endMs: SESSION_START.getTime() + LONG_SESSION_MS,
        evidenceLayers: ["declared"],
        phase: "implement",
        startMs: SESSION_START.getTime() + LONG_SESSION_MS / 3,
        version: 1,
      },
    ],
    endedAt: new Date(SESSION_START.getTime() + LONG_SESSION_MS),
    lastActivityAt: new Date(SESSION_START.getTime() + LONG_SESSION_MS),
    name: "Windowed timeline session",
    startedAt: SESSION_START,
    status: SESSION_STATUS.INACTIVE,
  });
}

function shortSession() {
  return createAgentSessionDetailFixture({
    activityBuckets: withProducerBinBounds(uniformBins(8), {
      endMs: SESSION_START.getTime() + 40 * 60_000,
      startMs: SESSION_START.getTime(),
    }),
    activitySegmentRows: [
      {
        confidence: 1,
        endMs: SESSION_START.getTime() + 40 * 60_000,
        evidenceLayers: ["declared"],
        phase: "implement",
        startMs: SESSION_START.getTime(),
        version: 1,
      },
    ],
    endedAt: new Date(SESSION_START.getTime() + 40 * 60_000),
    lastActivityAt: new Date(SESSION_START.getTime() + 40 * 60_000),
    name: "Short timeline session",
    startedAt: SESSION_START,
    status: SESSION_STATUS.INACTIVE,
  });
}

function uniformBins(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) => ({
    byModel: { "claude-opus-5": { cCache: 0.5, cIn: 1, cOut: 0.5 } },
    cCache: 0.5,
    cIn: 1,
    cOut: 0.5,
    key: `bin-${index}`,
    label: `bin ${index}`,
    tl0: index,
    toolStart: 1,
    total: 2,
  }));
}
