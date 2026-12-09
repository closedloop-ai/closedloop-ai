import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import type { TimelineStackSegment } from "@repo/app/agents/lib/session-timeline-stacks";
import { SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { BucketJumpBlock, getBucketCost } from "./activity-bucket-rendering";
import { buildBucketAccessibleCosts } from "./session-timeline-bar-labels";
import { SessionTimelineBars } from "./session-timeline-bars";

const STAGE_DETAIL_WIDTH_PX = 936;

function makeBucket(
  index: number,
  cost: number,
  overrides: Partial<ActivityBucket> = {}
): ActivityBucket {
  return {
    byModel: {
      "gpt-5.5": { cCache: cost * 0.2, cIn: cost * 0.5, cOut: cost * 0.3 },
    },
    cCache: cost * 0.2,
    cIn: cost * 0.5,
    cOut: cost * 0.3,
    key: `bar-${index}`,
    label: `${index * 5}m`,
    tl0: index,
    toolStart: 2,
    total: 6,
    ...overrides,
  };
}

function stageBuckets(): ActivityBucket[] {
  return [
    makeBucket(0, 4.2),
    makeBucket(1, 11.75),
    makeBucket(2, 27.75),
    makeBucket(3, 8.55),
    makeBucket(4, 14.95),
    makeBucket(5, 0),
    makeBucket(6, 18.15),
    makeBucket(7, 21.35),
    makeBucket(8, 12.4, { tl0: null }),
    makeBucket(9, 6.8),
    makeBucket(10, 24.55),
    makeBucket(11, 0),
  ];
}

const STAGE_BUCKETS = stageBuckets();
const STAGE_MAX_COST = Math.max(...STAGE_BUCKETS.map(getBucketCost));

function noBlocks(): (BucketJumpBlock | null)[] {
  return STAGE_BUCKETS.map(() => null);
}

function BarRowStage({
  caption,
  children,
}: Readonly<{ caption: ReactNode; children: ReactNode }>) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <p style={{ fontSize: 13, margin: 0, maxWidth: "44rem", opacity: 0.75 }}>
        {caption}
      </p>
      <div className="sd3-actbar" style={{ maxWidth: STAGE_DETAIL_WIDTH_PX }}>
        <div className="sd3-act-head">
          <span className="sd3-act-title">Session Timeline</span>
        </div>
        <div className="sd3-bars2-wrap">{children}</div>
      </div>
    </div>
  );
}

const meta = {
  title: "Composites v1.0/Agents/Detail/Session Timeline Bars",
  component: SessionTimelineBars,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    accessibleCosts: buildBucketAccessibleCosts({
      buckets: STAGE_BUCKETS,
      costsSynthesized: false,
    }),
    buckets: STAGE_BUCKETS,
    costUnmeasured: false,
    disabled: false,
    hoverIndex: null,
    jumpBlocks: noBlocks(),
    maxCost: STAGE_MAX_COST,
    onHover: () => {},
    onJump: () => {},
    unreadFromIndex: STAGE_BUCKETS.length,
  },
} satisfies Meta<typeof SessionTimelineBars>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => (
      <BarRowStage caption="A measured strip. Every priced bar carries the in/out/cache stack; index 5 is an interior gap and index 11 a trailing idle slice — the two zero-cost treatments that mean different things.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const UnreadTail: Story = {
  args: { unreadFromIndex: 8 },
  decorators: [
    (Story) => (
      <BarRowStage caption="Everything from index 8 on is unread — real time with no evidence either way, not observed quiet. Rendered decorative and named once by the caption beneath the strip.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const BlockedBuckets: Story = {
  args: {
    jumpBlocks: STAGE_BUCKETS.map((bucket, index) => {
      if (bucket.tl0 == null) {
        return BucketJumpBlock.NoTurn;
      }
      return index === 2 || index === 7
        ? BucketJumpBlock.NotInReadTranscript
        : null;
    }),
  },
  decorators: [
    (Story) => (
      <BarRowStage caption="Index 8 caught no transcript turn at all; indices 2 and 7 carry a turn that is absent from the transcript on screen (a `subagent:` view). All three withdraw the affordance with `.no-jump` + `aria-disabled` while keeping their cost in the accessible name.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const BlockedBucketsResolvableReach: Story = {
  args: BlockedBuckets.args,
  decorators: [
    (Story) => (
      <BarRowStage caption="The blocked strip above with `session-timeline-resolvable-reach` on: indices 2, 7 and 8 now keep their own small hit box, so no bar offers a column-tall target for a click it cannot answer. Every jumpable bar still gets the full column.">
        <Story />
      </BarRowStage>
    ),
  ],
  parameters: {
    appCore: {
      enabledFlags: [SESSION_TIMELINE_RESOLVABLE_REACH_FEATURE_FLAG_KEY],
    },
  },
};

export const SynthesizedCosts: Story = {
  args: {
    accessibleCosts: buildBucketAccessibleCosts({
      buckets: STAGE_BUCKETS,
      costsSynthesized: true,
    }),
    costUnmeasured: true,
  },
  decorators: [
    (Story) => (
      <BarRowStage caption="A synthesized read: hatched active bars, no cost stack, and no figure in any accessible name — the strip stops publishing money it cannot stand behind, while the bars still draw at their placeholder heights.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const ColumnHitTarget: Story = {
  decorators: [
    (Story) => (
      <BarRowStage caption="Every anchored bar reaches the full column height for clicks and hover. Index 8 (anchorless) keeps its small target on purpose.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const DisabledStrip: Story = {
  args: { disabled: true },
  decorators: [
    (Story) => (
      <BarRowStage caption="Disabled with reach enabled: no bar takes `.reach`, so the cursor, the hover outline and the hit box all settle on one answer instead of offering a column-tall dead target.">
        <Story />
      </BarRowStage>
    ),
  ],
};

export const GroupedByModel: Story = {
  args: { stacks: groupedByModelStacks() },
  decorators: [
    (Story) => (
      <BarRowStage caption="Group by model: each bar is cut by model rather than by token type, painted from the open-set colour vars. Zero-cost columns take no segments, so idle still reads as idle.">
        <Story />
      </BarRowStage>
    ),
  ],
};

function groupedByModelStacks(): TimelineStackSegment[][] {
  return STAGE_BUCKETS.map((bucket) => {
    const cost = getBucketCost(bucket);
    if (cost <= 0) {
      return [];
    }
    return [
      {
        colorVar: "var(--chart-1)",
        key: "claude-opus-4",
        label: "claude-opus-4",
        value: cost * 0.62,
      },
      {
        colorVar: "var(--chart-2)",
        key: "gpt-5.5",
        label: "gpt-5.5",
        value: cost * 0.28,
      },
      {
        colorVar: "var(--chart-3)",
        key: "claude-3-5-haiku",
        label: "claude-3-5-haiku",
        value: cost * 0.1,
      },
    ];
  });
}
