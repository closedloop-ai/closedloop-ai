import {
  aggregateSessionCostShares,
  singleSessionCostBreakdown,
} from "@repo/app/shared/lib/session-cost/session-cost-shares";
import {
  PRD_830_ARTIFACT,
  prd830CostBreakdown,
  prd830LongListCostBreakdown,
  prd830NotAttributedBreakdown,
  prd830PartialCostBreakdown,
  prd830ZeroCostBreakdown,
  ses101424CostAllocation,
} from "@repo/app/test/fixtures/document-sessions/prd-830-cost-shares";
import { Badge } from "@repo/design-system/components/ui/badge";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, userEvent, within } from "storybook/test";
import { SessionCostBreakdownList } from "./session-cost-breakdown";
import {
  SessionCostBreakdownPanel,
  SessionCostSummary,
  type SessionCostSummaryBreakdown,
} from "./session-cost-summary";

const meta = {
  title: "Composites/Artifacts/Session Cost",
  tags: ["stable"],
  component: SessionCostSummary,
  args: {
    attributedValue: "$842.00",
    estimatedValue: "$2,347.19",
    sessionCountLabel: "19 sessions",
  },
  argTypes: {
    attributedValue: { control: "text" },
    estimatedValue: { control: "text" },
    sessionCountLabel: { control: "text" },
    breakdown: { control: false },
    describedBy: { control: false },
  },
  decorators: [
    (Story) => (
      <div className="flex justify-end p-6 text-[length:var(--text-sm,0.8125rem)]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SessionCostSummary>;
export default meta;
type Story = StoryObj<typeof meta>;

export const SummaryAttributed: Story = { name: "Summary: Attributed" };

export const SummaryWholeCost: Story = {
  name: "Summary: Whole Cost",
  args: { attributedValue: "$2,347.19", estimatedValue: undefined },
};

export const SummaryPartial: Story = {
  name: "Summary: Partial Data",
  args: { attributedValue: "$827.39*", estimatedValue: "$2,164.58*" },
};

export const SummaryUnavailable: Story = {
  name: "Summary: Unavailable",
  args: { attributedValue: "Unavailable", estimatedValue: "Unavailable" },
};

export const SummaryMeasuredZero: Story = {
  name: "Summary: Measured Zero",
  args: { attributedValue: "$0.00" },
};

export const SummaryBreakdownOpen: Story = {
  name: "Summary: Breakdown Open",
  args: { breakdown: prd830CostBreakdown },
  parameters: { layout: "fullscreen" },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: ATTRIBUTED_FIGURE_NAME,
      })
    );
    await expect(
      await within(canvasElement.ownerDocument.body).findByText("Unattributed")
    ).toBeVisible();
  },
};

function Frame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="w-[32rem] rounded-lg border bg-popover p-3">{children}</div>
  );
}

const fixtureOnly = { controls: { disable: true } };

const DESIGN_ONLY = ["!stable", "experimental"];

export const BreakdownOneSession: Story = {
  name: "Breakdown: One Session Split",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => (
    <Frame>
      <SessionCostBreakdownList
        breakdown={singleSessionCostBreakdown(
          ses101424CostAllocation,
          PRD_830_ARTIFACT
        )}
      />
    </Frame>
  ),
};

export const BreakdownAllSessions: Story = {
  name: "Breakdown: All Sessions",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830CostBreakdown} />,
};

export const BreakdownSessionOpen: Story = {
  name: "Breakdown: Session Open",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830CostBreakdown} />,
  play: async ({ canvasElement }) => {
    const session = within(canvasElement).getByRole("button", {
      name: SES_101424_NAME,
    });
    await userEvent.click(session);
    await expect(session).toHaveAttribute("aria-expanded", "true");
  },
};

export const BreakdownPartial: Story = {
  name: "Breakdown: Partial Data",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830PartialCostBreakdown} />,
};

export const BreakdownUnavailable: Story = {
  name: "Breakdown: Unavailable",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => (
    <Frame>
      <SessionCostBreakdownList
        breakdown={aggregateSessionCostShares(
          prd830CostBreakdown.allocations.map((allocation) => ({
            ...allocation,
            totalUsd: null,
          })),
          PRD_830_ARTIFACT
        )}
      />
    </Frame>
  ),
};

export const BreakdownMeasuredZero: Story = {
  name: "Breakdown: Measured Zero",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830ZeroCostBreakdown} />,
};

export const BreakdownNotAttributed: Story = {
  name: "Breakdown: Not Attributed",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830NotAttributedBreakdown} />,
};

export const BreakdownLongList: Story = {
  name: "Breakdown: Long List",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830LongListCostBreakdown} />,
};

export const BreakdownLongListExpanded: Story = {
  name: "Breakdown: Long List Expanded",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => <Panel breakdown={prd830LongListCostBreakdown} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getAllByRole("button", {
        name: OVERFLOW_TOGGLE_NAME,
      })[0] ?? canvasElement
    );
    await expect(
      within(canvasElement).getAllByRole("button", { name: "Show less" })[0]
    ).toBeVisible();
  },
};

export const SessionDetailSection: Story = {
  name: "Session Detail: Cost By Artifact",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => (
    <Frame>
      <SessionCostBreakdownList
        breakdown={singleSessionCostBreakdown(ses101424CostAllocation)}
      />
    </Frame>
  ),
};

export const OptionalHeaderBadge: Story = {
  name: "Optional: Header Cost Badge",
  tags: DESIGN_ONLY,
  parameters: fixtureOnly,
  render: () => (
    <div className="flex items-center gap-3">
      <span className="font-semibold text-[length:var(--text-xl,1.25rem)]">
        Inbox V2
      </span>
      <Badge className="tabular-nums" variant="muted">
        $934.58
      </Badge>
    </div>
  ),
};

function Panel({
  breakdown,
}: Readonly<{ breakdown: SessionCostSummaryBreakdown }>) {
  return (
    <Frame>
      <SessionCostBreakdownPanel breakdown={breakdown} />
    </Frame>
  );
}

const ATTRIBUTED_FIGURE_NAME = /Attributed session cost/;
const SES_101424_NAME = /SES-101424/;
const OVERFLOW_TOGGLE_NAME = /^\+\d+$/;
