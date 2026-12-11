import type {
  ActivityBucket,
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import {
  TRACE_ROW_SELECTOR,
  TRACE_SCROLL_OUTCOME_MESSAGE,
  TraceScrollOutcome,
} from "@repo/app/agents/lib/trace-scroll-target";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { toast } from "@repo/design-system/components/ui/sonner";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { info: vi.fn() },
}));

import {
  createAgentSessionDetailFixture,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  makeDbPromptRow,
  makeDbSayRow,
  makeTimelineBucket,
  stubScrollAwareRowRects,
} from "./session-timeline-scroll-harness";

const SESSION_ID = "session-jump-position";
const JUMP_TO_ACTIVITY_BUCKET_NAME = /jump to activity bucket/i;

const TURN_TIMES = [
  "2026-06-10T12:00:00.000Z",
  "2026-06-10T12:30:00.000Z",
  "2026-06-10T13:00:00.000Z",
  "2026-06-10T13:30:00.000Z",
] as const;

const RESOLVED_ROW_COLUMN_CENTRE = "52.083333333333336%";
const IDLE_BUCKET_NAME = /^Activity bucket /;
const CLICKED_COLUMN = 12;

function timedTurnItems(): TurnItem[] {
  return TURN_TIMES.map((t, row) => {
    const options = { row, sessionId: SESSION_ID, t, text: `turn ${row}` };
    return row % 2 === 0 ? makeDbPromptRow(options) : makeDbSayRow(options);
  });
}

function jumpableBuckets(): ActivityBucket[] {
  return TURN_TIMES.map((_, index) =>
    makeTimelineBucket({ label: `${index * 30}m`, tl0: index })
  );
}

function bucketsWithIdleSlice(): ActivityBucket[] {
  const buckets = jumpableBuckets();
  buckets[1] = makeTimelineBucket({ label: "30m", tl0: null });
  return buckets;
}

function positionSession(buckets: ActivityBucket[]): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date(TURN_TIMES[0]),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [],
    turnItems: timedTurnItems(),
    activityBuckets: withProducerBinBounds(buckets, {
      endMs: Date.parse("2026-06-10T13:31:00.000Z"),
      startMs: Date.parse(TURN_TIMES[0]),
    }),
    markers: [],
  });
}

async function renderDetail(
  buckets: ActivityBucket[] = jumpableBuckets()
): Promise<HTMLElement> {
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={positionSession(buckets)}
      />
    </AppCoreStoryProviders>
  );
  await screen.findByText("turn 3");
  const scroller = document.querySelector<HTMLElement>(".sd3-scroll");
  if (!scroller) {
    throw new Error("Expected the transcript scroll container");
  }
  stubScrollAwareRowRects(scroller);
  scroller.scrollTop = 0;
  vi.mocked(toast.info).mockClear();
  return scroller;
}

function hereMarker(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".sd3-bars2-wrap .tl-here");
}

function jumpableBars(): HTMLElement[] {
  return screen.getAllByRole("button", { name: JUMP_TO_ACTIVITY_BUCKET_NAME });
}

function unpaintTranscriptAnchors(scroller: HTMLElement): void {
  for (const row of scroller.querySelectorAll<HTMLElement>(
    TRACE_ROW_SELECTOR
  )) {
    row.removeAttribute("data-row");
  }
}

describe("a Session Timeline click moves the line to the clicked bucket (ISS-5843)", () => {
  it("puts the line on that bucket and takes the transcript with it", async () => {
    const user = userEvent.setup();
    const scroller = await renderDetail();

    expect(hereMarker()).toBeNull();

    await user.click(jumpableBars()[CLICKED_COLUMN]);

    expect(hereMarker()?.style.left).toBe(RESOLVED_ROW_COLUMN_CENTRE);
    expect(scroller.scrollTop).toBeGreaterThan(0);
  });
});

describe("a Session Timeline jump that cannot land moves nothing (ISS-5843)", () => {
  it("leaves the line off rather than pointing at a place the transcript never reached", async () => {
    const user = userEvent.setup();
    const scroller = await renderDetail();
    unpaintTranscriptAnchors(scroller);

    await user.click(jumpableBars()[CLICKED_COLUMN]);

    expect(scroller.scrollTop).toBe(0);
    expect(hereMarker()).toBeNull();
  });

  it("still tells the reader why, because the bar could not have warned them", async () => {
    const user = userEvent.setup();
    const scroller = await renderDetail(jumpableBuckets());
    unpaintTranscriptAnchors(scroller);

    await user.click(jumpableBars()[CLICKED_COLUMN]);

    expect(toast.info).toHaveBeenCalledWith(
      TRACE_SCROLL_OUTCOME_MESSAGE[TraceScrollOutcome.EmptyTranscript],
      { id: `trace-jump-${TraceScrollOutcome.EmptyTranscript}` }
    );
    expect(hereMarker()).toBeNull();
  });

  it("says nothing at all when the bucket had nowhere to go", async () => {
    const user = userEvent.setup();
    const scroller = await renderDetail(bucketsWithIdleSlice());

    const [idle] = screen.getAllByRole("button", { name: IDLE_BUCKET_NAME });
    await user.click(idle);

    expect(scroller.scrollTop).toBe(0);
    expect(hereMarker()).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });
});
