import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { TIMELINE_VISIBLE_COLUMNS } from "@repo/app/shared/lib/timeline-column-clock";
import {
  stubContainerWidthPx,
  stubResizableContainerWidthPx,
} from "@repo/app/test/mocks/container-width";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatBucketBarLabel,
  formatBucketTooltipTotal,
  getBucketCost,
} from "../activity-bucket-rendering";
import {
  createAgentSessionDetailFixture,
  createTurnItemsSpanning,
  withProducerBinBounds,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { buildBucketAccessibleCosts } from "../session-timeline-bar-labels";
import { withProviders } from "./agent-session-detail-view.test-helpers";

const RAIL_SELECTOR = ".sd3-bars2-lbls";
const RAIL_CELL_SELECTOR = ".sd3-bar2-lbl";
const BAR_SELECTOR = ".sd3-bar2";

const DETAIL_RAIL_WIDTH_PX = 720;

const VERY_WIDE_RAIL_WIDTH_PX = 6000;

const RENDERED_COLUMNS = TIMELINE_VISIBLE_COLUMNS;

const RUN_START_ISO = "2026-06-10T10:00:00.000Z";
const RUN_END_ISO = "2026-06-10T12:00:00.000Z";

const PRINTED_MONEY_RE = /^\$/;

const PEAK_COLUMN_LABEL = "$40.65";

const NAMED_WITH_COST_RE = /activity bucket .+, \$/i;

function createDenseBuckets(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) => {
    const cost = 8.55 + (index % 7) * 3.2;
    return {
      key: `dense-${index}`,
      label: `${index * 5}m`,
      cIn: cost * 0.5,
      cOut: cost * 0.3,
      cCache: cost * 0.2,
      total: 6,
      toolStart: 2,
      tl0: index,
      byModel: {
        "gpt-5.5": { cIn: cost * 0.5, cOut: cost * 0.3, cCache: cost * 0.2 },
      },
    } satisfies ActivityBucket;
  });
}

function denseSession(bucketCount: number) {
  return createAgentSessionDetailFixture({
    activityBuckets: withProducerBinBounds(createDenseBuckets(bucketCount), {
      endMs: Date.parse(RUN_END_ISO),
      startMs: Date.parse(RUN_START_ISO),
    }),
    turnItems: createTurnItemsSpanning(RUN_START_ISO, RUN_END_ISO),
  });
}

function renderStrip(bucketCount: number, railWidthPx: number) {
  const restore = stubContainerWidthPx(railWidthPx);
  const result = render(
    withProviders(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={denseSession(bucketCount)}
      />
    )
  );
  return { restore, ...result };
}

function printedLabels(container: HTMLElement): string[] {
  return [...container.querySelectorAll(RAIL_CELL_SELECTOR)]
    .map((cell) => cell.textContent ?? "")
    .filter((text) => text.length > 0);
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("Session Timeline cost rail density (ISS-5761)", () => {
  it("prints the peak alone at a normal detail width", () => {
    const { container, restore } = renderStrip(37, DETAIL_RAIL_WIDTH_PX);
    restoreContainerWidth = restore;

    expect(container.querySelector(RAIL_SELECTOR)).not.toBeNull();
    expect(container.querySelectorAll(RAIL_CELL_SELECTOR)).toHaveLength(
      RENDERED_COLUMNS
    );
    const labels = printedLabels(container);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatch(PRINTED_MONEY_RE);
    expect(labels).toEqual([PEAK_COLUMN_LABEL]);
  });

  it("prints every label on the same columns when the rail is wide enough", () => {
    const { container, restore } = renderStrip(37, VERY_WIDE_RAIL_WIDTH_PX);
    restoreContainerWidth = restore;

    expect(printedLabels(container)).toHaveLength(RENDERED_COLUMNS);
  });

  it("makes the same call for a sparse producer strip as a dense one", () => {
    const { container, restore } = renderStrip(6, DETAIL_RAIL_WIDTH_PX);
    restoreContainerWidth = restore;

    expect(container.querySelectorAll(RAIL_CELL_SELECTOR)).toHaveLength(
      RENDERED_COLUMNS
    );
    const labels = printedLabels(container);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatch(PRINTED_MONEY_RE);
  });

  it("keeps every bucket's cost in the accessible name when the rail is quiet", () => {
    const { container, restore } = renderStrip(37, DETAIL_RAIL_WIDTH_PX);
    restoreContainerWidth = restore;

    const named = [...container.querySelectorAll("button.sd3-bar2")].map(
      (bar) => bar.getAttribute("aria-label") ?? ""
    );
    expect(named).not.toHaveLength(0);
    for (const name of named) {
      expect(name).toMatch(NAMED_WITH_COST_RE);
    }
  });

  it("goes quiet when the pane is dragged narrow, and speaks again when it widens", () => {
    const { restore, setWidth } = stubResizableContainerWidthPx(
      VERY_WIDE_RAIL_WIDTH_PX
    );
    restoreContainerWidth = restore;
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={denseSession(37)}
        />
      )
    );
    expect(printedLabels(container)).toHaveLength(RENDERED_COLUMNS);

    act(() => setWidth(DETAIL_RAIL_WIDTH_PX));
    expect(printedLabels(container)).toHaveLength(1);
    expect(container.querySelectorAll(RAIL_CELL_SELECTOR)).toHaveLength(
      RENDERED_COLUMNS
    );

    act(() => setWidth(VERY_WIDE_RAIL_WIDTH_PX));
    expect(printedLabels(container)).toHaveLength(RENDERED_COLUMNS);
  });

  it("never nests a rail cell inside a bar, so no bar-scoped rule can govern it", () => {
    const { container, restore } = renderStrip(37, DETAIL_RAIL_WIDTH_PX);
    restoreContainerWidth = restore;

    expect(
      container.querySelectorAll(`${BAR_SELECTOR} ${RAIL_CELL_SELECTOR}`)
    ).toHaveLength(0);
    expect(
      container.querySelectorAll(RAIL_CELL_SELECTOR).length
    ).toBeGreaterThan(0);
  });
});

describe("buildBucketAccessibleCosts (ISS-5761)", () => {
  it("names every priced bucket's cost", () => {
    expect(
      buildBucketAccessibleCosts({
        buckets: createDenseBuckets(3),
        costsSynthesized: false,
      })
    ).toEqual(["$8.55", "$11.75", "$14.95"]);
  });

  it("names a four-figure bucket EXACTLY, not with the rail's abbreviation", () => {
    const [bucket] = createDenseBuckets(1);
    expect(
      buildBucketAccessibleCosts({
        buckets: [
          { ...bucket, cIn: 900.5, cOut: 150.25, cCache: 58.11 },
          { ...bucket, cIn: 1_000_000, cOut: 0, cCache: 0 },
        ],
        costsSynthesized: false,
      })
    ).toEqual(["$1,108.86", "$1,000,000.00"]);
  });

  it("agrees with the bucket tooltip's total, which is the exact figure's home", () => {
    const [bucket] = createDenseBuckets(1);
    const priced = { ...bucket, cIn: 900.5, cOut: 150.25, cCache: 58.11 };
    expect(
      buildBucketAccessibleCosts({
        buckets: [priced],
        costsSynthesized: false,
      })
    ).toEqual([formatBucketTooltipTotal(getBucketCost(priced))]);
  });

  it("keeps the rail's compact print, so only the NAME gained precision", () => {
    expect(formatBucketBarLabel(1108.86)).toBe("~$1.1k");
  });

  it("names nothing on a synthesized strip, which publishes no figures", () => {
    expect(
      buildBucketAccessibleCosts({
        buckets: createDenseBuckets(3),
        costsSynthesized: true,
      })
    ).toEqual([null, null, null]);
  });

  it("names nothing for a zero-cost bucket rather than announcing $0.00", () => {
    const [bucket] = createDenseBuckets(1);
    expect(
      buildBucketAccessibleCosts({
        buckets: [{ ...bucket, cIn: 0, cOut: 0, cCache: 0 }],
        costsSynthesized: false,
      })
    ).toEqual([null]);
  });
});
