import { metrics } from "@repo/app/agents/lib/session-mock-data";
import { KpiDeltaPlaceholder } from "@repo/app/insights/components/kpi-delta-placeholder";
import {
  SummaryCardRow,
  summaryCardClass,
} from "@repo/app/shared/components/summary-card-row";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import {
  MetricCardLane,
  MetricCardLaneList,
} from "@repo/design-system/components/ui/primitives/metric-card-lane";
import {
  MetricDeltaTreatment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import type { Meta, StoryObj } from "@storybook/react";

const meta = {
  title: "Composites v1.0/Data Display/Metric Card",
  component: MetricCard,
  tags: ["deprecated", "autodocs"],
  argTypes: {
    label: {
      control: "text",
      description: "Uppercase caption rendered above the value.",
    },
    value: {
      control: "text",
      description: "Formatted metric value (string or number).",
    },
    unitLabel: {
      control: "text",
      description: "Unit suffix rendered beside the value (FEA-2416).",
    },
    detail: {
      control: "text",
      description: "Secondary caption in the footer.",
    },
    trend: {
      control: "text",
      description: "Emphasised trend text aligned to the footer end.",
    },
    delta: {
      control: { type: "select" },
      options: [undefined, -8, 0, 12],
      description:
        "Period-over-period change (`number`). Renders a signed chip whose glyph follows the number's direction and whose colour follows `deltaPolarity`. When omitted, `deltaPlaceholder` (if provided) fills the same delta slot.",
    },
    deltaPolarity: {
      control: { type: "radio" },
      options: [
        MetricPolarity.HigherIsBetter,
        MetricPolarity.LowerIsBetter,
        MetricPolarity.Neutral,
      ],
      description:
        'Which direction is GOOD for this metric (ISS-4633). Defaults to `higher-is-better`; a spend/latency/backlog metric MUST pass `lower-is-better` or a rise renders as if the card were improving. The caption leads with a visible "better"/"worse" so the verdict is never colour-only.',
    },
    deltaLabel: {
      control: "text",
      description: 'Caption beside the delta chip (e.g. "vs. prior 90 days").',
    },
    deltaTreatment: {
      control: { type: "radio" },
      options: [
        MetricDeltaTreatment.Legacy,
        MetricDeltaTreatment.NeutralPill,
        MetricDeltaTreatment.UnifiedPill,
      ],
      description:
        "Which delta chrome the CONSUMER resolved (ISS-5842, ISS-6493). Defaults to `legacy`, so a caller that passes nothing renders exactly what shipped before. `neutral-pill` pills every tone and KEEPS the verdict word; `unified-pill` is its strict superset and also drops the word. Only a NEUTRAL tone renders differently across the three — scored tones share geometry and colour throughout.",
    },
    deltaPlaceholder: {
      control: false,
      description:
        '"No comparison" affordance rendered in the delta slot when `delta` is omitted, so the footer layout stays stable across ranges.',
    },
    sparkline: {
      control: "object",
      description:
        "Recent values, oldest first; when the delta is a number and at least two points are finite, the chip renders a sparkline instead of an icon. A `null` is a bucket that could not be computed: it holds its own slot and breaks the stroke there rather than closing the line over it.",
    },
    sparklineWithoutDelta: {
      control: "boolean",
      description:
        "Opt in to drawing `sparkline` in the delta slot even with no numeric delta (ISS-10363), so a card with a real series and no prior window is not left blank.",
    },
    info: {
      control: "object",
      description: "`{ what, how? }` explainer rendered in a label popover.",
    },
    placeholder: {
      control: "boolean",
      description:
        'Dims the card and adds a "Sample" badge for placeholder data.',
    },
    loading: {
      control: "boolean",
      description:
        "Keeps the card frame (label, info, footer/detail) and skeletons ONLY the value while it hydrates — the partial-load pattern, never a bare slab.",
    },
    valueUnavailable: {
      control: "boolean",
      description:
        'Forces the no-data value slot for a non-null placeholder value. A nullish `value` triggers the same state automatically, so callers usually pass `value={null}` instead of setting this. Renders `valueUnavailableLabel` ("No data") muted at the SAME 2xl size the value occupies — the card keeps full opacity (unlike `muted`, which dims the whole card for a failed read) and stays baseline-aligned with a sibling that has a value.',
    },
    valueUnavailableLabel: {
      control: "text",
      description:
        'Copy for the no-data value slot when the value is absent (default "No data").',
    },
    hideWhenUnavailable: {
      control: "boolean",
      description:
        "ISS-9730, off by default: a NOT-COMPUTABLE card renders nothing at all — no card, no glyph, no caption — instead of the no-data slot. Only that one state hides: `loading` keeps its skeleton, `muted` (a FAILED read) keeps rendering because an error is not an absence, and a real `0` was never a no-data state. In `packages/app` the value comes from `useMetricCardHideUnavailable()`; the primitive takes it as a prop because the design system is gated from reading app flags.",
    },
  },
  parameters: {
    layout: "centered",
  },
  args: {
    label: "Active sessions",
    value: 18,
    className: "w-[280px]",
  },
} satisfies Meta<typeof MetricCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-[960px] gap-4 md:grid-cols-2 xl:grid-cols-4">
      {metrics.map((metric) => (
        <MetricCard key={metric.label} {...metric} />
      ))}
    </div>
  ),
  parameters: { controls: { disable: true } },
};

export const WithUnitLabel: Story = {
  args: {
    label: "Avg. session length",
    value: 42,
    unitLabel: "min",
    detail: "P50 across all agents",
  },
};

export const WithDelta: Story = {
  args: {
    label: "Events processed",
    value: "28.4k",
    delta: 12,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.HigherIsBetter,
  },
};

export const WithNegativeDelta: Story = {
  args: {
    label: "Failed sessions",
    value: 6,
    delta: -8,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.HigherIsBetter,
  },
};

export const LowerIsBetterRising: Story = {
  args: {
    label: "Cost",
    value: "$123,607",
    delta: 38,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.LowerIsBetter,
  },
};

export const NeutralPolarity: Story = {
  args: {
    label: "Tokens",
    value: "24.1B",
    delta: 38,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.Neutral,
  },
};

export const FlatDelta: Story = {
  args: {
    label: "Merged PRs",
    value: 42,
    delta: 0,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.HigherIsBetter,
  },
};

export const NeutralPillTreatment: Story = {
  args: {
    label: "Tokens",
    value: "24.1B",
    delta: -52,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.Neutral,
    deltaTreatment: MetricDeltaTreatment.NeutralPill,
  },
  name: "Neutral delta, NeutralPill treatment",
};

export const WithDeltaPlaceholder: Story = {
  args: {
    label: "Estimated cost",
    value: "$219.43",
    deltaPlaceholder: <KpiDeltaPlaceholder />,
    detail: "Awaiting first full comparison window",
  },
};

export const WithSparkline: Story = {
  args: {
    label: "Running agents",
    value: 44,
    delta: 11,
    deltaLabel: "vs. prior 90 days",
    deltaPolarity: MetricPolarity.HigherIsBetter,
    sparkline: [28, 31, 30, 34, 38, 41, 44],
  },
};

export const StandaloneSparkline: Story = {
  args: {
    label: "Total LOC pushed",
    value: "18,402",
    detail: "Last 90 days",
    sparkline: [28, 31, 30, 34, 38, 41, 44],
    sparklineWithoutDelta: true,
  },
  name: "Standalone sparkline (no delta)",
};

export const StandaloneSparklineWithGaps: Story = {
  render: () => (
    <div className="grid w-[600px] grid-cols-2 gap-4">
      <MetricCard
        detail="Partial coverage"
        label="Median PR size"
        sparkline={[28, null, 30, 34, null, null, 44]}
        sparklineWithoutDelta
        value="34"
      />
      <MetricCard
        detail="Complete coverage"
        label="Median PR size"
        sparkline={[28, 29, 30, 34, 38, 41, 44]}
        sparklineWithoutDelta
        value="34"
      />
    </div>
  ),
  name: "Standalone sparkline holds uncomputable buckets open",
};

export const StandaloneSparklineBesidePlaceholder: Story = {
  args: {
    label: "Merge rate",
    value: "72%",
    sparkline: [61, 64, 63, 68, 70, 71, 72],
    sparklineWithoutDelta: true,
    deltaPlaceholder: (
      <KpiDeltaPlaceholder reason="No prior window to compare" />
    ),
  },
  name: "Standalone sparkline beside a no-comparison placeholder",
};

export const WithInfoTooltip: Story = {
  args: {
    label: "Events processed",
    value: "28.4k",
    info: {
      what: "Total realtime events ingested across all connected agents.",
      how: "Counted from the ingest pipeline over the selected time range.",
    },
  },
  name: "With info popover",
};

export const Placeholder: Story = {
  args: {
    label: "Estimated cost",
    value: "$219.43",
    detail: "Last 30 days",
    placeholder: true,
  },
};

export const Loading: Story = {
  args: {
    label: "Sessions",
    value: 0,
    detail: "Importing your history",
    info: {
      what: "Agent sessions matching the current filters and time range.",
      how: "Count of session records in the active filter set.",
    },
    loading: true,
  },
};

export const ValueUnavailable: Story = {
  args: {
    label: "Value per $",
    value: null,
    detail: "This branch merged, but its lines changed haven't synced yet.",
    info: {
      what: "Total lines changed (added + removed) per dollar spent.",
      how: "Lines changed ÷ estimated cost. Prefers the connected PR's live LOC.",
    },
  },
  name: "Value unavailable (no data)",
};

export const ValueUnavailableBesideValue: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-[576px] grid-cols-2 gap-4">
      <MetricCard
        detail="Lines changed ÷ estimated cost"
        label="Value per $"
        value="128 LOC/$"
      />
      <MetricCard
        detail="Estimated cost is unavailable."
        label="Value per $"
        value={null}
      />
    </div>
  ),
  name: "Value unavailable beside a value",
};

export const WrappingLabelBaseline: Story = {
  tags: ["!manifest"],
  render: () => (
    <SummaryCardRow>
      <MetricCard
        className={summaryCardClass()}
        detail="in the selected range"
        label="Sessions"
        value="1,284"
      />
      <MetricCard
        className={summaryCardClass()}
        detail="+$412 if billed to API"
        info={{
          what: "What the matched sessions cost that's not covered by a subscription or seat.",
        }}
        label={WRAPPING_FIXTURE_LABEL}
        value="$19,608"
      />
      <MetricCard
        className={summaryCardClass()}
        detail="merged in the selected range"
        label="PRs Shipped"
        value="96"
      />
    </SummaryCardRow>
  ),
  name: "Wrapping label keeps the baseline",
};

export const WrappingLabelNarrowColumn: Story = {
  globals: { viewport: { value: "360-720" } },
  tags: ["!manifest"],
  render: () => (
    <SummaryCardRow wrapBelow>
      <MetricCard
        className={summaryCardClass(true)}
        detail="in the selected range"
        label="Sessions"
        value="1,284"
      />
      <MetricCard
        className={summaryCardClass(true)}
        detail="+$412 if billed to API"
        label={WRAPPING_FIXTURE_LABEL}
        value="$19,608"
      />
    </SummaryCardRow>
  ),
  name: "Wrapping label in a narrow column",
};

const WRAPPING_FIXTURE_LABEL = "A Deliberately Long Metric Label";

export const WithLanes: Story = {
  args: {
    label: "Total estimated cost",
    value: "$154,524",
    delta: -4.2,
    deltaPolarity: MetricPolarity.LowerIsBetter,
    deltaLabel: "vs. prior 30 days",
    lanes: (
      <MetricCardLaneList>
        <MetricCardLane label="API-billed" share="0.0%" value="$0" />
        <MetricCardLane
          label="Subscription-covered"
          share=">99.9%"
          value="$154,314"
        />
        <MetricCardLane label="Billing unknown" share="0.1%" value="$210" />
      </MetricCardLaneList>
    ),
  },
};

export const LanesWithWrappingLabel: Story = {
  args: {
    label: "Total estimated cost",
    value: "$8,413",
    lanes: (
      <MetricCardLaneList>
        <MetricCardLane
          label="Subscription-covered"
          share="94.9%"
          value="$7,980"
        />
        <MetricCardLane
          label="Not subscription-covered"
          muted
          share="5.1%"
          value="$433"
        />
      </MetricCardLaneList>
    ),
  },
};

export const WithoutLanes: Story = {
  args: {
    label: "Total estimated cost",
    value: "$154,524",
    detail: "+$154,314 if billed to API",
  },
};

export const HiddenWhenUnavailable: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-[880px] grid-cols-3 gap-4">
      <MetricCard detail="Last 30 days" label="Merged PRs" value="42" />
      <MetricCard
        detail="Estimated cost is unavailable."
        hideWhenUnavailable
        label="Value per $"
        value={null}
      />
      <MetricCard detail="Last 30 days" label="Median PR size" value="148" />
    </div>
  ),
  name: "Hidden when unavailable (gate on)",
};

export const HideGateSpares: Story = {
  tags: ["!manifest"],
  render: () => (
    <div className="grid w-[880px] grid-cols-3 gap-4">
      <MetricCard
        detail="Importing your history"
        hideWhenUnavailable
        label="Sessions"
        loading
        value={null}
      />
      <MetricCard
        detail="Unavailable"
        hideWhenUnavailable
        label="Merge rate"
        muted
        value="—"
      />
      <MetricCard
        detail="Last 30 days"
        hideWhenUnavailable
        label="AI spend"
        value="$0.00"
      />
    </div>
  ),
  name: "Hide gate spares loading, failed, and a real zero",
};
