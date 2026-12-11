import type {
  ActivityBucket,
  AgentSessionDetail,
} from "@repo/api/src/types/agent-session";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createAgentSessionDetailFixture,
  createTurnItemsSpanning,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const SESSION_ID = "session-hit-target-1";
const BUCKET_BUTTON_NAME = /activity bucket/i;
const REACH_CLASS = "reach";
const RUN_START_ISO = "2026-06-10T10:00:00.000Z";
const RUN_END_ISO = "2026-06-10T12:00:00.000Z";
const ANCHORLESS_NAME_RE = /^Activity bucket .+, \$\d/;

function buckets(): ActivityBucket[] {
  return [
    {
      label: "12:00",
      cIn: 0.001,
      cOut: 0.001,
      cCache: 0,
      total: 2,
      toolStart: 1,
      tl0: 0,
      byModel: {},
    },
    {
      label: "12:30",
      cIn: 0.4,
      cOut: 0.3,
      cCache: 0.2,
      total: 9,
      toolStart: 4,
      tl0: null,
      byModel: {},
    },
  ];
}

function session(): AgentSessionDetail {
  return createAgentSessionDetailFixture({
    id: SESSION_ID,
    harness: "claude",
    activityBuckets: withProducerBinBounds(buckets(), {
      endMs: Date.parse(RUN_END_ISO),
      startMs: Date.parse(RUN_START_ISO),
    }),
    turnItems: createTurnItemsSpanning(RUN_START_ISO, RUN_END_ISO),
  });
}

function renderTimeline(): HTMLElement[] {
  render(
    <AppCoreStoryProviders>
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={session()}
      />
    </AppCoreStoryProviders>
  );
  return screen.getAllByRole("button", { name: BUCKET_BUTTON_NAME });
}

describe("Session Timeline column hit target (ISS-5548)", () => {
  it("gives a low-value bar the full-column hit target", () => {
    const [tinyBar] = renderTimeline();

    expect(tinyBar).toHaveClass(REACH_CLASS);
    expect(tinyBar.style.height).toBe("9%");
  });

  it("leaves a bucket with no transcript anchor at its original target", () => {
    const anchorlessBar = lastBar(renderTimeline());

    expect(anchorlessBar).not.toHaveClass(REACH_CLASS);
  });

  it("does not name an anchorless bucket as a jump", () => {
    const anchorlessBar = lastBar(renderTimeline());

    expect(anchorlessBar.getAttribute("aria-label")).toMatch(
      ANCHORLESS_NAME_RE
    );
  });
});

function lastBar(bars: HTMLElement[]): HTMLElement {
  const bar = bars.at(-1);
  if (!bar) {
    throw new Error("the timeline rendered no bars");
  }
  return bar;
}
