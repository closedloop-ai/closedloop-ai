import type {
  ActivityBucket,
  AgentSessionDetail,
} from "@repo/api/src/types/agent-session";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getBucketKey } from "../activity-bucket-rendering";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  findTooltipLabel,
  withProviders,
} from "./agent-session-detail-view.test-helpers";
import {
  createLimitTurnItems,
  getOnlyGreenTimelineDot,
} from "./session-detail-timeline-test-helpers";

const _PR_1634_OPEN_LINK_NAME = /1634\s*open/i;
const _FEA_3628_LINK_NAME = /FEA-3628/;
const _PRD_538_LINK_NAME = /PRD-538/;
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("green timeline dot tooltip stability (FEA-3414 / FEA-3428)", () => {
  it("shows the same tooltip on a green commit dot that the other dot colors show", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createKeylessBucketGreenDotSession()}
      />
    );

    const greenDot = getOnlyGreenTimelineDot();
    await user.hover(greenDot);
    expect(await findTooltipLabel("Commits & PRs")).toBeInTheDocument();
    expect(screen.getByText("Checkpoint commit")).toBeInTheDocument();
  });

  it("groups the marker swatch and label in the tooltip header", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createKeylessBucketGreenDotSession()}
      />
    );

    await user.hover(getOnlyGreenTimelineDot());
    const label = await findTooltipLabel("Commits & PRs");
    const labelGroup = label.closest(".sd3-tip-mklabel");

    expect(labelGroup).toBeInTheDocument();
    expect(labelGroup).toHaveTextContent("Commits & PRs");
    expect(labelGroup?.parentElement).toHaveClass("sd3-tip-mkhead");
    expect(labelGroup?.querySelector(".sd3-tip-swatch")).toBeInTheDocument();
  });

  it("derives a unique, stable dot-cell key for keyless server buckets so hover cannot remount the rail", () => {
    const buckets: (ActivityBucket | undefined)[] = [
      {
        label: "12:00:00",
        cIn: 0.4,
        cOut: 0.3,
        cCache: 0.1,
        total: 3,
        toolStart: 1,
        tl0: 0,
        byModel: {},
      },
      {
        label: "",
        cIn: 0,
        cOut: 0,
        cCache: 0,
        total: 0,
        toolStart: 0,
        tl0: null,
        byModel: {},
      },
      {
        label: "",
        cIn: 0,
        cOut: 0,
        cCache: 0,
        total: 0,
        toolStart: 0,
        tl0: null,
        byModel: {},
      },
    ];

    const keys = buckets.map((bucket, index) => getBucketKey(bucket, index));
    expect(new Set(keys).size).toBe(keys.length);
    const keysAgain = buckets.map((bucket, index) =>
      getBucketKey(bucket, index)
    );
    expect(keysAgain).toEqual(keys);
    expect(getBucketKey(undefined, 4)).toBe("missing-bucket-4");
    expect(getBucketKey(undefined, 4)).not.toBe(getBucketKey(undefined, 5));
  });

  it("does not repaint the dot rail on hover — the same green dot node survives the tooltip re-render", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createKeylessBucketGreenDotSession()}
      />
    );

    const greenDotBefore = getOnlyGreenTimelineDot();
    await user.hover(greenDotBefore);
    await findTooltipLabel("Commits & PRs");
    expect(getOnlyGreenTimelineDot()).toBe(greenDotBefore);
  });
});

function createKeylessBucketGreenDotSession(): AgentSessionDetail {
  const idleBucket = (label: string): ActivityBucket => ({
    label,
    cIn: 0,
    cOut: 0,
    cCache: 0,
    total: 0,
    toolStart: 0,
    tl0: null,
    byModel: {},
  });
  const activeBucket = (label: string, tl0: number): ActivityBucket => ({
    label,
    cIn: 0.4,
    cOut: 0.3,
    cCache: 0.1,
    total: 3,
    toolStart: 1,
    tl0,
    byModel: { "gpt-5.5": { cIn: 0.4, cOut: 0.3, cCache: 0.1 } },
  });
  return createAgentSessionDetailFixture({
    activityBuckets: [
      activeBucket("12:00:00", 0),
      idleBucket(""),
      idleBucket(""),
      activeBucket("12:16:00", 8),
    ],
    endedAt: new Date("2026-06-10T12:20:00.000Z"),
    events: [],
    markers: [
      {
        kind: "commit",
        label: "Checkpoint commit",
        t: "12:16:00",
        tl: 8,
        x: 90,
      },
    ],
    name: "Green dot key-stability session",
    startedAt: new Date("2026-06-10T12:00:00.000Z"),
    throttles: [],
    throttleSources: [],
    turnItems: createLimitTurnItems(),
    updatedAt: new Date("2026-06-10T12:20:00.000Z"),
  });
}

function renderDetail(ui: React.ReactElement) {
  return render(withProviders(ui));
}
