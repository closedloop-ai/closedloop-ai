import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { timelinePeakBucketLabel } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import {
  TRACE_EVENTS_TRUNCATED_CAPTION,
  TRACE_TOO_MANY_EVENTS_TO_PLOT,
  TRACE_UNREAD_TAIL_LEGEND,
} from "@repo/app/shared/lib/trace-truncation-copy";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { SessionActivityTimeline } from "../session-activity-timeline";
import type { SessionTimelineSummarySession } from "../session-timeline-summary";

const EMPTY_STRIP_COPY = "No activity recorded for this session.";
const HERE_SELECTOR = ".tl-here";
const BAR_SELECTOR = ".sd3-bar2";
const RUN_START_MS = Date.parse("2026-06-10T10:00:00.000Z");
const FIVE_MINUTES_MS = 5 * 60_000;
const RUN_END_MS = RUN_START_MS + 12 * FIVE_MINUTES_MS;
const PEAK_LABEL = timelinePeakBucketLabel(TimelineScale.FiveMinutes);

function windowedBuckets(): ActivityBucket[] {
  return Array.from({ length: 12 }, (_, index) => ({
    ...bucket(`b${index}`, index === 3 ? 900 : 100),
    binEndMs: RUN_START_MS + (index + 1) * FIVE_MINUTES_MS,
    binStartMs: RUN_START_MS + index * FIVE_MINUTES_MS,
  }));
}

const SUMMARY_SESSION: SessionTimelineSummarySession = {
  endedAt: "2026-06-10T11:00:00.000Z",
  estimatedCost: 1,
  inputTokens: 10,
  lastActivityAt: "2026-06-10T11:00:00.000Z",
  outputTokens: 10,
  startedAt: "2026-06-10T10:00:00.000Z",
  status: SESSION_STATUS.INACTIVE,
};

function bucket(label: string, total: number): ActivityBucket {
  return {
    byModel: {},
    cCache: 0,
    cIn: total,
    cOut: 0,
    label,
    tl0: null,
    toolStart: 0,
    total,
  };
}

function renderStrip(
  buckets: ActivityBucket[],
  options: {
    activeRow?: number | null;
    barCostsUnpublished?: boolean;
    eventsTruncated?: true;
    windowed?: boolean;
  } = {}
) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        {children}
      </FeatureFlagAdapterProvider>
    );
  }
  return render(
    <SessionActivityTimeline
      activeRow={options.activeRow ?? null}
      activeRowMs={null}
      axisDurationLabel="1h 0m"
      barCostsUnpublished={options.barCostsUnpublished ?? false}
      buckets={buckets}
      eventsTruncated={options.eventsTruncated}
      isRowInReadTranscript={() => false}
      limitDotEvents={[]}
      markers={[]}
      onJump={vi.fn()}
      ownerLabel="Owner"
      sourceWindow={
        options.windowed ? { endMs: RUN_END_MS, startMs: RUN_START_MS } : null
      }
      span={{ first: "0:00", last: "1:00" }}
      summarySession={SUMMARY_SESSION}
    />,
    { wrapper: Wrapper }
  );
}

describe("SessionActivityTimeline (direct)", () => {
  it("says no activity was recorded for an empty, untruncated strip", () => {
    renderStrip([]);
    expect(screen.getByText(EMPTY_STRIP_COPY)).toBeInTheDocument();
    expect(screen.queryByText(TRACE_TOO_MANY_EVENTS_TO_PLOT)).toBeNull();
  });

  it("says there were too many events to plot for an empty, truncated strip", () => {
    renderStrip([], { eventsTruncated: true });
    expect(screen.getByText(TRACE_TOO_MANY_EVENTS_TO_PLOT)).toBeInTheDocument();
    expect(screen.queryByText(EMPTY_STRIP_COPY)).toBeNull();
  });

  it("renders no truncation caption when the read was complete", () => {
    renderStrip([bucket("a", 5), bucket("b", 0)]);
    expect(screen.queryByText(TRACE_UNREAD_TAIL_LEGEND)).toBeNull();
    expect(screen.queryByText(TRACE_EVENTS_TRUNCATED_CAPTION)).toBeNull();
  });

  it("names the shaded tail when a truncated strip ends in empty columns", () => {
    renderStrip([bucket("a", 5), bucket("b", 0)], { eventsTruncated: true });
    expect(screen.getByText(TRACE_UNREAD_TAIL_LEGEND)).toBeInTheDocument();
    expect(screen.queryByText(TRACE_EVENTS_TRUNCATED_CAPTION)).toBeNull();
  });

  it("uses the plain truncated caption when the last column carries activity", () => {
    renderStrip([bucket("a", 0), bucket("b", 5)], { eventsTruncated: true });
    expect(
      screen.getByText(TRACE_EVENTS_TRUNCATED_CAPTION)
    ).toBeInTheDocument();
    expect(screen.queryByText(TRACE_UNREAD_TAIL_LEGEND)).toBeNull();
  });

  it("draws no you-are-here marker when no row is active", () => {
    const { container } = renderStrip([bucket("a", 5), bucket("b", 5)]);
    expect(container.querySelector(HERE_SELECTOR)).toBeNull();
  });

  it("draws the you-are-here marker over the bars when a row is active", () => {
    const { container } = renderStrip([bucket("a", 5), bucket("b", 5)], {
      activeRow: 0,
    });
    expect(container.querySelector(HERE_SELECTOR)).not.toBeNull();
  });

  it("omits the peak fact when the strip has no projection to name a scale by", () => {
    renderStrip([bucket("a", 5)]);
    expect(screen.queryByText(PEAK_LABEL, { exact: false })).toBeNull();
  });

  it("names the peak bucket with its figure on a projected strip", () => {
    renderStrip(windowedBuckets(), {
      windowed: true,
    });
    const peak = screen.getByText(PEAK_LABEL, { exact: false });
    expect(peak.textContent).toContain("$");
  });

  it("withholds the peak figure when bar costs are unpublished", () => {
    renderStrip(windowedBuckets(), {
      barCostsUnpublished: true,
      windowed: true,
    });
    const peak = screen.getByText(PEAK_LABEL, { exact: false });
    expect(peak.textContent).not.toContain("$");
  });

  it("opens the hover card for a hovered bar", () => {
    const { container } = renderStrip(windowedBuckets(), {
      windowed: true,
    });
    const bars = container.querySelectorAll(BAR_SELECTOR);
    expect(bars.length).toBeGreaterThan(0);
    const before = document.body.textContent ?? "";
    const target = bars[3];
    if (!target) {
      throw new Error("expected a fourth bar");
    }
    fireEvent.mouseEnter(target);
    expect(document.body.textContent).not.toBe(before);
    fireEvent.mouseLeave(target);
    expect(document.body.textContent).toBe(before);
  });
});
