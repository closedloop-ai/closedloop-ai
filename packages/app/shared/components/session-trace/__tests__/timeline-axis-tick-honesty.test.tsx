import { resolveTimelineAxis } from "@repo/app/shared/components/session-trace/use-session-timeline-window";
import {
  formatMonthDayTime,
  formatTime,
} from "@repo/app/shared/lib/date-utils";
import { formatDuration } from "@repo/app/shared/lib/format-utils";
import { SESSION_TIMELINE_AXIS_SPAN_TITLE } from "@repo/app/shared/lib/session-trace/timeline-duration";
import type { SessionTimelineWindowSource } from "@repo/app/shared/lib/session-trace/timeline-window-bounds";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getSessionSpan, SessionTimelineAxis } from "../timeline-axis";

const MULTI_DAY_WINDOW = {
  endMs: new Date(2026, 5, 14, 2, 46, 33).getTime(),
  startMs: new Date(2026, 5, 10, 9, 4, 11).getTime(),
};

const SAME_DAY_WINDOW = {
  endMs: new Date(2026, 5, 10, 14, 46, 33).getTime(),
  startMs: new Date(2026, 5, 10, 9, 4, 11).getTime(),
};

const SUB_MINUTE_WINDOW = {
  endMs: new Date(2026, 5, 10, 9, 4, 58).getTime(),
  startMs: new Date(2026, 5, 10, 9, 4, 11).getTime(),
};

const MINUTE_STRADDLING_WINDOW = {
  endMs: new Date(2026, 5, 10, 9, 5, 1).getTime(),
  startMs: new Date(2026, 5, 10, 9, 4, 59).getTime(),
};

const JUST_UNDER_AN_HOUR_WINDOW = {
  endMs: new Date(2026, 5, 10, 10, 3, 47).getTime(),
  startMs: new Date(2026, 5, 10, 9, 4, 11).getTime(),
};

const AXIS_ROW_SELECTOR = ".sd3-act-axis";
const END_TICK_CLASS = "justify-self-end";
const AXIS_TOTAL_LABEL = "93h 42m";
const SECONDS_PRECISION_RE = /:\d{2}:\d{2}/;
const TOTAL_SECONDS_RE = /\d+s$/;

const NO_RESOLVABLE_INSTANTS: SessionTimelineWindowSource = {
  endedAt: null,
  lastActivityAt: undefined,
  startedAt: undefined,
  updatedAt: undefined,
};

function axisForWindow(window: { endMs: number; startMs: number }) {
  return {
    end: new Date(window.endMs),
    start: new Date(window.startMs),
    window,
  };
}

function renderAxis(span: { first: string; last: string }) {
  return render(
    <AppCoreStoryProviders>
      <SessionTimelineAxis axisDurationLabel={AXIS_TOTAL_LABEL} span={span} />
    </AppCoreStoryProviders>
  );
}

function tickPrecisionReport(window: { endMs: number; startMs: number }) {
  const total = formatDuration(
    new Date(window.startMs),
    new Date(window.endMs)
  );
  const span = getSessionSpan(axisForWindow(window));
  const totalCarriesSeconds = TOTAL_SECONDS_RE.test(total);
  return {
    first: SECONDS_PRECISION_RE.test(span.first),
    last: SECONDS_PRECISION_RE.test(span.last),
    total: totalCarriesSeconds,
    window: `${total} (${window.startMs}→${window.endMs})`,
  };
}

describe("Session Timeline axis ticks (ISS-4955)", () => {
  it("date-qualifies BOTH ticks when the session crosses a day boundary", () => {
    const span = getSessionSpan(axisForWindow(MULTI_DAY_WINDOW));

    expect(span.first).toBe(
      formatMonthDayTime(new Date(MULTI_DAY_WINDOW.startMs))
    );
    expect(span.last).toBe(
      formatMonthDayTime(new Date(MULTI_DAY_WINDOW.endMs))
    );
    const windowYear = String(new Date(MULTI_DAY_WINDOW.startMs).getFullYear());
    expect(span.first).not.toContain(windowYear);
    expect(span.first).not.toContain(" at ");
  });

  it("keeps bare clock times for a same-day session — the date would be noise", () => {
    const span = getSessionSpan(axisForWindow(SAME_DAY_WINDOW));

    expect(span.first).toBe(formatTime(new Date(SAME_DAY_WINDOW.startMs)));
    expect(span.last).toBe(formatTime(new Date(SAME_DAY_WINDOW.endMs)));
  });

  it("prints ONE precision, and it is the precision of the total between the ticks", () => {
    const reports = [
      SAME_DAY_WINDOW,
      MULTI_DAY_WINDOW,
      JUST_UNDER_AN_HOUR_WINDOW,
      SUB_MINUTE_WINDOW,
      MINUTE_STRADDLING_WINDOW,
    ].map(tickPrecisionReport);

    expect(
      reports.filter(
        (report) =>
          report.first !== report.total || report.last !== report.total
      )
    ).toEqual([]);
    expect(reports.some((report) => report.total)).toBe(true);
    expect(reports.some((report) => !report.total)).toBe(true);
  });

  it("never prints two identical ticks with a nonzero span claimed between them", () => {
    const subMinute = getSessionSpan(axisForWindow(SUB_MINUTE_WINDOW));
    expect(subMinute.first).not.toBe(subMinute.last);

    const straddling = getSessionSpan(axisForWindow(MINUTE_STRADDLING_WINDOW));
    expect(straddling.first).toMatch(SECONDS_PRECISION_RE);
    expect(straddling.last).toMatch(SECONDS_PRECISION_RE);
  });

  it("renders NOTHING, never the word Unknown, when no instant resolves", () => {
    const span = getSessionSpan(resolveTimelineAxis(NO_RESOLVABLE_INSTANTS));

    expect(span.first).toBe("");
    expect(span.last).toBe("");
  });

  it("drops BOTH ticks when only one edge resolves — half an axis is worse than none", () => {
    const halfResolved: SessionTimelineWindowSource = {
      endedAt: null,
      lastActivityAt: undefined,
      startedAt: new Date(SAME_DAY_WINDOW.startMs),
      updatedAt: undefined,
    };

    const span = getSessionSpan(resolveTimelineAxis(halfResolved));

    expect(span.first).toBe("");
    expect(span.last).toBe("");
  });

  it("ignores a persisted session.span", () => {
    const fallbackAxis = {
      end: new Date(SAME_DAY_WINDOW.endMs),
      start: new Date(SAME_DAY_WINDOW.startMs),
      window: null,
    };

    const span = getSessionSpan(fallbackAxis);

    expect(span.first).toBe(formatTime(new Date(SAME_DAY_WINDOW.startMs)));
    expect(span.last).toBe(formatTime(new Date(SAME_DAY_WINDOW.endMs)));
    expect(span.first).not.toBe("stored-first");
    expect(span.last).not.toBe("stored-last");
  });

  it("resolves the end tick on the SAME precedence as the caption for a swept session", () => {
    const lastActivityAt = new Date(2026, 5, 10, 9, 0, 0);
    const sweptEndedAt = new Date(2026, 5, 10, 17, 0, 0);
    const swept = {
      endedAt: sweptEndedAt,
      lastActivityAt,
      startedAt: new Date(2026, 5, 10, 20, 0, 0),
      updatedAt: undefined,
    };

    const axis = resolveTimelineAxis(swept);
    const span = getSessionSpan(axis);

    expect(axis.window).toBeNull();
    expect(new Date(axis.end as Date).getTime()).toBe(sweptEndedAt.getTime());
    expect(span.last).toBe(formatTime(sweptEndedAt));
    expect(span.last).not.toBe(formatTime(lastActivityAt));
  });

  it("keeps the axis a three-cell row with the caption in the middle track and the end tick pushed right", () => {
    const { container } = renderAxis({
      first: "Jun 10, 9:04 AM",
      last: "Jun 14, 2:46 AM",
    });

    const row = container.querySelector<HTMLElement>(AXIS_ROW_SELECTOR);
    const cells = [...(row?.children ?? [])];
    expect(cells).toHaveLength(3);
    expect(cells[1]).toHaveAttribute("title", SESSION_TIMELINE_AXIS_SPAN_TITLE);
    expect(cells[2]?.className).toContain(END_TICK_CLASS);
  });
});
