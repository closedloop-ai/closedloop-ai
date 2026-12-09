import { SESSION_TIMELINE_LEGEND_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { TimelineStackSegment } from "@repo/app/agents/lib/session-timeline-stacks";
import type { DotColor } from "@repo/app/shared/components/session-trace/activity-dot-rendering";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, within } from "storybook/test";
import { SessionTimelineDotRail } from "./session-timeline-dot-rail";
import { SessionTimelineLegend } from "./session-timeline-legend";

const STAGE_DETAIL_WIDTH_PX = 936;

const JUMP_TO_DOT_NAME = /^Jump to /;

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Timeline Dot Rail",
  component: SessionTimelineDotRail,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    buckets: stageBuckets(),
    cells: mixedLaneCells(),
    disabled: false,
    hoverDot: null,
    onHoverDot: () => {},
    onJump: () => {},
  },
} satisfies Meta<typeof SessionTimelineDotRail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => (
      <DotRailStage caption="A measured rail. Column 3 carries all three lanes at once, which is the densest a column gets; every dot here has a transcript row behind it, so all of them offer a jump.">
        <Story />
      </DotRailStage>
    ),
  ],
};

export const HoveredDot: Story = {
  args: { hoverDot: { bucketIndex: 3, color: "g" } },
  decorators: [
    (Story) => (
      <DotRailStage caption="Hover acquired on the green lane of column 3 — the crowded column, which is where the affordance has to work hardest.">
        <Story />
      </DotRailStage>
    ),
  ],
};

export const WithdrawnNoJump: Story = {
  args: { cells: rowlessCells(), hoverDot: { bucketIndex: 3, color: "g" } },
  decorators: [
    (Story) => (
      <DotRailStage caption="Every lane rowless: the dots still mark that something happened, but they no longer offer — or announce — a jump. Hover is pinned on column 3 to show the growth is gone too.">
        <Story />
      </DotRailStage>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const dot of canvas.getAllByRole("button")) {
      await expect(dot).toHaveAttribute("aria-disabled", "true");
    }
    await expect(
      canvas.queryByRole("button", { name: JUMP_TO_DOT_NAME })
    ).not.toBeInTheDocument();
  },
};

export const DisabledStrip: Story = {
  args: { disabled: true },
  decorators: [
    (Story) => (
      <DotRailStage caption="Disabled: the rail still shows where events fell, but no dot is a live control.">
        <Story />
      </DotRailStage>
    ),
  ],
};

export const PaletteKey: Story = {
  parameters: {
    appCore: { enabledFlags: [] },
  },
  decorators: [
    (Story) => (
      <DotRailStage caption="Every bar colour the strip can paint, in the key above the rail's three marks. Steering is a magenta square, commits and PRs a violet circle, failures and limits a crimson diamond: none shares a hue with a bar, and each mark has its own shape, which is what tells them apart when colour cannot.">
        <Story />
      </DotRailStage>
    ),
  ],
  render: (args) => (
    <>
      <SessionTimelineLegend
        buckets={args.buckets}
        cells={args.cells}
        costUnmeasured={false}
        stacks={allChartSlotStacks()}
      />
      <SessionTimelineDotRail {...args} />
    </>
  ),
};

export const PaletteKeyDark: Story = {
  ...PaletteKey,
  globals: { theme: "dark" },
};

function DotRailStage({
  caption,
  children,
}: Readonly<{ caption: ReactNode; children: ReactNode }>) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ fontSize: 13, margin: 0, maxWidth: "44rem", opacity: 0.75 }}>
        {caption}
      </p>
      <div className="sd3-actbar" style={{ maxWidth: STAGE_DETAIL_WIDTH_PX }}>
        <div className="sd3-act-head">
          <span className="sd3-act-title">Session Timeline</span>
        </div>
        {children}
      </div>
    </div>
  );
}

function stageBuckets(): ActivityBucket[] {
  return Array.from({ length: 8 }, (_, index) => ({
    byModel: {},
    cCache: 0,
    cIn: 0,
    cOut: 0,
    key: `dot-${index}`,
    label: `${index * 5}m`,
    tl0: index,
    toolStart: 0,
    total: 0,
  }));
}

function dotEvent(
  kind: ActivityMarker["kind"],
  label: string,
  row: number
): Omit<ActivityMarker, "x"> {
  return { kind, label, t: "9:05 AM", tl: row };
}

function withoutRow(
  event: Omit<ActivityMarker, "x">
): Omit<ActivityMarker, "x"> {
  const { tl: _row, ...rowless } = event;
  return rowless;
}

function emptyLanes(): Record<DotColor, Omit<ActivityMarker, "x">[]> {
  return { b: [], g: [], r: [] };
}

function mixedLaneCells(): Record<DotColor, Omit<ActivityMarker, "x">[]>[] {
  return stageBuckets().map((_, index) => {
    const cell = emptyLanes();
    if (index === 1 || index === 3 || index === 6) {
      cell.b.push(dotEvent("prompt", "Try the other adapter", index * 10));
    }
    if (index === 3 || index === 4) {
      cell.g.push(dotEvent("commit", "Commit pushed", index * 10 + 1));
    }
    if (index === 3 || index === 5) {
      cell.r.push(dotEvent("fail", "CI failed — flaky seed", index * 10 + 2));
    }
    if (index === 6) {
      cell.b.push(dotEvent("frust", "Still not right", index * 10 + 3));
    }
    return cell;
  });
}

function rowlessCells(): Record<DotColor, Omit<ActivityMarker, "x">[]>[] {
  return mixedLaneCells().map((cell) => ({
    b: cell.b.map(withoutRow),
    g: cell.g.map(withoutRow),
    r: cell.r.map(withoutRow),
  }));
}

function allChartSlotStacks(): TimelineStackSegment[][] {
  return [
    "claude-opus-4-1",
    "claude-sonnet-4-5",
    "claude-haiku-4-5",
    "gpt-5",
    "gemini-2.5-pro",
  ].map((model, index) => [
    {
      colorVar: `var(--chart-${index + 1})`,
      key: model,
      label: model,
      value: 1,
    },
  ]);
}
