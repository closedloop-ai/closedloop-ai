import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import {
  MetricCardLane,
  MetricCardLaneList,
} from "@repo/design-system/components/ui/primitives/metric-card-lane";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatCurrencyWhole } from "../../../shared/lib/format-utils";
import {
  type CostCardPresentation,
  CostCardPresentationMode,
} from "./cost-card-presentation";
import { SESSIONS_COST_BREAKDOWN_DISCLOSURE_LABEL } from "./cost-metric-card";

const SHARE_LOWER_BOUND = 0.1;
const SHARE_UPPER_BOUND = 99.9;

function formatLaneShare(amount: number, total: number): string | undefined {
  if (!(Number.isFinite(amount) && Number.isFinite(total)) || total <= 0) {
    return undefined;
  }
  const share = (amount / total) * 100;
  if (share > 0 && share < SHARE_LOWER_BOUND) {
    return `<${SHARE_LOWER_BOUND.toFixed(1)}%`;
  }
  if (share > SHARE_UPPER_BOUND && share < 100) {
    return `>${SHARE_UPPER_BOUND.toFixed(1)}%`;
  }
  return `${share.toFixed(1)}%`;
}

function allocateLaneRounding(
  amounts: readonly number[],
  total: number
): readonly number[] {
  if (!Number.isFinite(total)) {
    return amounts;
  }
  let largestIndex = -1;
  let largestValue = Number.NEGATIVE_INFINITY;
  let roundedSum = 0;
  for (const [index, amount] of amounts.entries()) {
    if (!Number.isFinite(amount)) {
      return amounts;
    }
    roundedSum += Math.round(amount);
    if (amount > largestValue) {
      largestValue = amount;
      largestIndex = index;
    }
  }
  const remainder = Math.round(total) - roundedSum;
  if (remainder === 0 || largestIndex === -1) {
    return amounts;
  }
  const absorbed = largestValue + remainder;
  if (Math.round(largestValue) < 1 || Math.round(absorbed) < 1) {
    return amounts;
  }
  return amounts.map((amount, index) =>
    index === largestIndex ? absorbed : amount
  );
}

const LANE_LABELS = {
  api: "API-billed",
  subscription: "Subscription-covered",
  unknown: "Billing unknown",
} as const;

export const COST_BREAKDOWN_DISCLOSURE_LABEL = "Cost breakdown";

const COST_BREAKDOWN_DISCLOSURE_HEADING_ID =
  "cost-breakdown-disclosure-heading";

export function buildCostBreakdownLanes(
  usage: AgentSessionUsageSummary | undefined
): ReactNode | undefined {
  if (usage === undefined) {
    return undefined;
  }
  const { totalEstimatedCost, subscriptionEstimatedCost } = usage;
  const metered = usage.meteredEstimatedCost;
  const unknown = usage.unknownEstimatedCost;
  if (
    !(
      Number.isFinite(totalEstimatedCost) &&
      totalEstimatedCost > 0 &&
      Number.isFinite(subscriptionEstimatedCost) &&
      typeof metered === "number" &&
      Number.isFinite(metered) &&
      typeof unknown === "number" &&
      Number.isFinite(unknown)
    )
  ) {
    return undefined;
  }
  const [api, subscription, billingUnknown] = allocateLaneRounding(
    [metered, subscriptionEstimatedCost, unknown],
    totalEstimatedCost
  );
  const lanes = (
    <MetricCardLaneList>
      <MetricCardLane
        label={LANE_LABELS.api}
        share={formatLaneShare(metered, totalEstimatedCost)}
        value={formatCurrencyWhole(api)}
      />
      <MetricCardLane
        label={LANE_LABELS.subscription}
        share={formatLaneShare(subscriptionEstimatedCost, totalEstimatedCost)}
        value={formatCurrencyWhole(subscription)}
      />
      <MetricCardLane
        label={LANE_LABELS.unknown}
        share={formatLaneShare(unknown, totalEstimatedCost)}
        value={formatCurrencyWhole(billingUnknown)}
      />
    </MetricCardLaneList>
  );
  return <CostBreakdownDisclosure>{lanes}</CostBreakdownDisclosure>;
}

function CostBreakdownDisclosure({ children }: { children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger className="-my-1 flex h-6 items-center gap-1 rounded-sm text-muted-foreground text-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {COST_BREAKDOWN_DISCLOSURE_LABEL}
        <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-labelledby={COST_BREAKDOWN_DISCLOSURE_HEADING_ID}
        className="w-80 p-3"
      >
        <p
          className="pb-2 font-semibold text-[11px] uppercase tracking-[0.12em]"
          id={COST_BREAKDOWN_DISCLOSURE_HEADING_ID}
        >
          {SESSIONS_COST_BREAKDOWN_DISCLOSURE_LABEL}
        </p>
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function resolveCostBreakdownLanes(
  presentation: Readonly<Pick<CostCardPresentation, "mode">>,
  usage: AgentSessionUsageSummary | undefined,
  dashed: boolean
): ReactNode | undefined {
  if (presentation.mode !== CostCardPresentationMode.Breakdown) {
    return undefined;
  }
  if (dashed) {
    return undefined;
  }
  return buildCostBreakdownLanes(usage);
}
