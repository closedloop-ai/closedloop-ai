import type {
  ActivityBucket,
  AgentSessionDetail,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { info: vi.fn() },
}));

import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  makeDbPromptRow,
  makeTimelineBucket,
  stubScrollAwareRowRects,
} from "./session-timeline-scroll-harness";

const SESSION_ID = "session-unrepaired-buckets";
const JUMP_TO_ACTIVITY_BUCKET_NAME = /jump to activity bucket/i;
const INERT_ACTIVITY_BUCKET_NAME = /^activity bucket/i;

const RAW_SYNC_INDEX_BUCKETS: readonly number[] = [40, 41, 42];

function untimedTurnItems(): TurnItem[] {
  return [0, 1, 2, 3].map((row) =>
    makeDbPromptRow({
      row,
      sessionId: SESSION_ID,
      t: "",
      text: `turn ${row}`,
    })
  );
}

function unrepairableBuckets(): ActivityBucket[] {
  return RAW_SYNC_INDEX_BUCKETS.map((tl0, index) =>
    makeTimelineBucket({ label: `${index * 30}m`, tl0 })
  );
}

function unrepairableSession(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    endedAt: new Date("2026-06-10T13:31:00.000Z"),
    updatedAt: new Date("2026-06-10T13:31:00.000Z"),
    lastActivityAt: new Date("2026-06-10T13:31:00.000Z"),
    transcripts: [],
    turnItems: untimedTurnItems(),
    activityBuckets: unrepairableBuckets(),
    markers: [],
  });
}

async function renderUnrepairableDetail(): Promise<HTMLElement> {
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={unrepairableSession()}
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
  return scroller;
}

describe("Session Timeline bars whose jump row could not be repaired (ISS-5124)", () => {
  it("never announces a jump it cannot make", async () => {
    await renderUnrepairableDetail();

    expect(
      screen.queryAllByRole("button", { name: JUMP_TO_ACTIVITY_BUCKET_NAME })
    ).toHaveLength(0);
    const inert = screen.getAllByRole("button", {
      name: INERT_ACTIVITY_BUCKET_NAME,
    });
    expect(inert.length).toBeGreaterThanOrEqual(RAW_SYNC_INDEX_BUCKETS.length);
    expect(inert).toHaveLength(costBars().length);
  });

  it("does not scroll the transcript to an anchor the bar never pointed at", async () => {
    const user = userEvent.setup();
    const scroller = await renderUnrepairableDetail();

    const bars = costBars();
    await user.click(bars[0]);

    expect(scroller.scrollTop).toBe(0);
    expect(document.querySelector(".st-flash")).toBeNull();
  });

  it("cannot land two distinct bars on one identical scroll position", async () => {
    const user = userEvent.setup();
    const scroller = await renderUnrepairableDetail();

    const bars = costBars();
    await user.click(bars[0]);
    const afterFirst = scroller.scrollTop;
    scroller.scrollTop = 0;
    await user.click(bars[2]);

    expect(afterFirst).toBe(0);
    expect(scroller.scrollTop).toBe(0);
  });

  it("withdraws the affordance too, not just the name", async () => {
    await renderUnrepairableDetail();

    const bars = screen.getAllByRole("button", {
      name: INERT_ACTIVITY_BUCKET_NAME,
    });
    expect(bars[0]).toHaveAttribute("aria-disabled", "true");
    expect(bars[0].className).toContain("no-jump");
  });
});

function costBars(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("button.sd3-bar2")];
}
