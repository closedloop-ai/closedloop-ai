import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { DotCell } from "@repo/app/agents/components/detail/session-timeline-dot-cells";
import {
  SESSION_TIMELINE_LEGEND_BARS_LABEL,
  SESSION_TIMELINE_LEGEND_DOTS_LABEL,
  SessionTimelineLegend,
} from "@repo/app/agents/components/detail/session-timeline-legend";
import type { TimelineDotEvent } from "@repo/app/agents/components/detail/session-timeline-strip-parts";
import {
  buildTimelineTokenTypeStacks,
  type TimelineStackSegment,
} from "@repo/app/agents/lib/session-timeline-stacks";
import {
  type DotColor,
  getDotSemantic,
  getDotShape,
  getDotShapeClassName,
} from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  getTimelineMarkerSemanticLabel,
  TIMELINE_MARKER_SEMANTIC_ORDER,
} from "@repo/app/shared/lib/timeline-marker-semantics";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const MODEL_A: TimelineStackSegment = {
  colorVar: "var(--chart-1)",
  key: "model-alpha",
  label: "model-alpha",
  value: 3,
};
const MODEL_B: TimelineStackSegment = {
  colorVar: "var(--chart-2)",
  key: "model-beta",
  label: "model-beta",
  value: 7,
};
const DISJOINT_COLUMNS: TimelineStackSegment[][] = [[MODEL_A], [MODEL_B]];

const DOT_LABELS = TIMELINE_MARKER_SEMANTIC_ORDER.map((semantic) =>
  getTimelineMarkerSemanticLabel(semantic)
);
const FULL_BUCKET = makeBucket({ cCache: 5, cIn: 3, cOut: 4 });
const CACHE_ONLY_BUCKET = makeBucket({ cCache: 5, cIn: 0, cOut: 0 });
const EMPTY_BUCKET = makeBucket({ cCache: 0, cIn: 0, cOut: 0 });
const TOKEN_TYPE_LABELS = [
  ...new Set(
    buildTimelineTokenTypeStacks([FULL_BUCKET]).flatMap((column) =>
      column.map((segment) => segment.label)
    )
  ),
].sort((left, right) => left.localeCompare(right));

const ALL_LANE_CELLS: DotCell[] = [
  { b: [makeDotEvent()], g: [makeDotEvent()], r: [makeDotEvent()] },
];
const STEERING_ONLY_CELLS: DotCell[] = [{ b: [makeDotEvent()], g: [], r: [] }];
const NO_DOT_CELLS: DotCell[] = [{ b: [], g: [], r: [] }];
const DOT_LANES_IN_ORDER = (["b", "g", "r"] as DotColor[]).sort(
  (left, right) =>
    TIMELINE_MARKER_SEMANTIC_ORDER.indexOf(getDotSemantic(left)) -
    TIMELINE_MARKER_SEMANTIC_ORDER.indexOf(getDotSemantic(right))
);

describe("SessionTimelineLegend (ISS-10598)", () => {
  it("names both colour systems, and unions the bar segments across columns", () => {
    renderLegend({ stacks: DISJOINT_COLUMNS });

    expect(readGroupNames()).toEqual([
      SESSION_TIMELINE_LEGEND_BARS_LABEL,
      SESSION_TIMELINE_LEGEND_DOTS_LABEL,
    ]);
    expect(readGroupEntries(SESSION_TIMELINE_LEGEND_BARS_LABEL)).toEqual([
      MODEL_A.label,
      MODEL_B.label,
    ]);
    expect(readGroupEntries(SESSION_TIMELINE_LEGEND_DOTS_LABEL)).toEqual(
      DOT_LABELS
    );
  });

  it("keeps each group's entries inside that group's own list", () => {
    renderLegend({ stacks: DISJOINT_COLUMNS });

    const barEntries = readGroupEntries(SESSION_TIMELINE_LEGEND_BARS_LABEL);
    const dotEntries = readGroupEntries(SESSION_TIMELINE_LEGEND_DOTS_LABEL);

    expect(barEntries.some((entry) => dotEntries.includes(entry))).toBe(false);

    const swatches = [...document.querySelectorAll("dd > [aria-hidden]")];
    expect(swatches).toHaveLength(barEntries.length + dotEntries.length);
    for (const swatch of swatches) {
      expect(swatch.getAttribute("aria-label")).toBeNull();
      expect(swatch.getAttribute("title")).toBeNull();
      expect(swatch.textContent).toBe("");
    }
  });

  it("still keys the bars on the null-stacks fallback the strip still paints", () => {
    renderLegend({ buckets: [FULL_BUCKET, EMPTY_BUCKET] });

    expect(readGroupEntries(SESSION_TIMELINE_LEGEND_BARS_LABEL)).toEqual(
      TOKEN_TYPE_LABELS
    );
  });

  it("names only the token types the fallback columns actually carry", () => {
    renderLegend({ buckets: [CACHE_ONLY_BUCKET] });

    const entries = readGroupEntries(SESSION_TIMELINE_LEGEND_BARS_LABEL);
    expect(entries).toHaveLength(1);
    expect(TOKEN_TYPE_LABELS).toHaveLength(3);
    expect(TOKEN_TYPE_LABELS).toContain(entries[0]);
  });

  it("renders nothing when the strip paints neither a segment nor a dot", () => {
    renderLegend({
      buckets: [EMPTY_BUCKET],
      cells: NO_DOT_CELLS,
    });

    expect(readGroupNames()).toEqual([]);
  });

  it("names only the dot kinds the rail actually plotted", () => {
    renderLegend({
      cells: STEERING_ONLY_CELLS,
      stacks: DISJOINT_COLUMNS,
    });

    expect(readGroupEntries(SESSION_TIMELINE_LEGEND_DOTS_LABEL)).toEqual([
      DOT_LABELS[0],
    ]);
  });

  it("draws each dot row in the shape its mark has on the rail", () => {
    renderLegend({ stacks: DISJOINT_COLUMNS });

    const dots = readGroupList(SESSION_TIMELINE_LEGEND_DOTS_LABEL);
    const marks = [...dots.querySelectorAll("dd [aria-hidden]")];
    expect(marks).toHaveLength(DOT_LANES_IN_ORDER.length);
    DOT_LANES_IN_ORDER.forEach((color, index) => {
      expect(marks[index]).toHaveClass(getDotShapeClassName(color));
      expect(marks[index]).toHaveAttribute("data-shape", getDotShape(color));
    });
  });

  it("withdraws the bar key, and only the bar key, when no stack is painted", () => {
    renderLegend({
      costUnmeasured: true,
      stacks: DISJOINT_COLUMNS,
    });

    expect(readGroupNames()).toEqual([SESSION_TIMELINE_LEGEND_DOTS_LABEL]);
    expect(readGroupEntries(SESSION_TIMELINE_LEGEND_DOTS_LABEL)).toEqual(
      DOT_LABELS
    );
  });

  it("renders the word the desktop e2e spec re-types", () => {
    expect(SESSION_TIMELINE_LEGEND_BARS_LABEL).toBe("Bars");
  });
});

function renderLegend({
  buckets = [],
  cells = ALL_LANE_CELLS,
  costUnmeasured = false,
  stacks = null,
}: {
  buckets?: readonly ActivityBucket[];
  cells?: readonly DotCell[];
  costUnmeasured?: boolean;
  stacks?: readonly (readonly TimelineStackSegment[])[] | null;
}) {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SessionTimelineLegend
        buckets={buckets}
        cells={cells}
        costUnmeasured={costUnmeasured}
        stacks={stacks}
      />
    </FeatureFlagAdapterProvider>
  );
}

function readGroupNames(): string[] {
  return [...document.querySelectorAll("dl")].map(
    (list) => list.querySelector("dt")?.textContent ?? ""
  );
}

function readGroupEntries(groupName: string): string[] {
  return [...readGroupList(groupName).querySelectorAll("dd")].map(
    (entry) => entry.textContent ?? ""
  );
}

function readGroupList(groupName: string): HTMLDListElement {
  const list = [...document.querySelectorAll("dl")].find(
    (candidate) => candidate.querySelector("dt")?.textContent === groupName
  );
  if (!list) {
    throw new Error(`No legend group named "${groupName}" was rendered`);
  }
  return list;
}

function makeBucket(
  costs: Readonly<{ cCache: number; cIn: number; cOut: number }>
): ActivityBucket {
  return {
    byModel: {},
    label: "bucket",
    tl0: null,
    toolStart: 0,
    total: 0,
    ...costs,
  };
}

function makeDotEvent(): TimelineDotEvent {
  return { kind: "prompt", label: "seeded", t: "00:00" };
}
