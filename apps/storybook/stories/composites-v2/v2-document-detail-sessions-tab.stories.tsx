import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { DocumentSessionsPanel } from "@repo/app/documents/components/document-sessions-tab";
import {
  DocumentSessionFilter,
  documentSessionsForFilter,
} from "@repo/app/documents/lib/document-session-contribution";
import type { SessionCostSummaryBreakdown } from "@repo/app/shared/components/session-cost/session-cost-summary";
import {
  prd830AttributedSessionsResponse,
  prd830CostBreakdown,
  prd830LongListCostBreakdown,
  prd830PartialCostBreakdown,
  prd830PartialCostResponse,
  prd830ZeroCostBreakdown,
  prd830ZeroCostResponse,
} from "@repo/app/test/fixtures/document-sessions/prd-830-cost-shares";
import {
  PRD_830_CONTRIBUTING_SESSION_IDS,
  prd830SessionsResponse,
} from "@repo/app/test/fixtures/document-sessions/prd-830-sessions";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { DocumentSessionsTabDemo } from "./v2-document-detail-tabs";

// No controls: every story reads a fixed fixture response.

const [CREATOR = ""] = PRD_830_CONTRIBUTING_SESSION_IDS;

function GroupedPanel({
  costBreakdown,
  data,
}: Readonly<{
  costBreakdown?: SessionCostSummaryBreakdown;
  data: DocumentSessionsResponse;
}>) {
  return (
    <TooltipProvider>
      <div className="flex h-screen flex-col bg-background">
        <DocumentSessionsPanel
          costBreakdown={costBreakdown}
          data={data}
          isError={false}
          isLoading={false}
          onRetry={fn()}
        />
      </div>
    </TooltipProvider>
  );
}

const meta = {
  title: "Composites/Artifacts/Documents/Document Detail/Sessions Tab",
  tags: ["preview"],
  render: () => <DocumentSessionsTabDemo />,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Dark: Story = { globals: { theme: "dark" } };

function sessionToggle(canvasElement: HTMLElement) {
  return within(canvasElement).getByRole("radiogroup", { name: "Sessions" });
}

export const GroupsAll: Story = {
  name: "Groups: All",
  render: () => <GroupedPanel data={prd830SessionsResponse} />,
  play: async ({ canvasElement }) => {
    const toggle = sessionToggle(canvasElement);
    await expect(
      within(toggle).getByRole("radio", { name: "All 19" })
    ).toBeChecked();
    await expect(
      within(toggle).getByRole("radio", { name: "Contributing only 3" })
    ).toBeEnabled();
    await expect(
      within(toggle).getByRole("radio", { name: "Related only 16" })
    ).toBeEnabled();
  },
};

export const GroupsContributingOnly: Story = {
  name: "Groups: Contributing Only",
  render: () => <GroupedPanel data={prd830SessionsResponse} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Contributing only 3",
      })
    );
    await expect(
      within(canvasElement).getByText("Combined session trace", {
        exact: false,
      })
    ).toHaveTextContent("3 sessions");
  },
};

export const GroupsRelatedOnly: Story = {
  name: "Groups: Related Only",
  render: () => <GroupedPanel data={prd830SessionsResponse} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Related only 16",
      })
    );
    await expect(
      within(canvasElement).getByText("Combined session trace", {
        exact: false,
      })
    ).toHaveTextContent("16 sessions");
  },
};

export const GroupsNoContributing: Story = {
  name: "Groups: No Contributing Sessions",
  render: () => (
    <GroupedPanel
      data={{ ...prd830SessionsResponse, contributingSessionIds: [] }}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Contributing only 0",
      })
    ).toBeDisabled();
  },
};

export const GroupsSingleSession: Story = {
  name: "Groups: Single Session",
  render: () => (
    <GroupedPanel
      data={{
        ...documentSessionsForFilter(
          prd830SessionsResponse,
          [CREATOR],
          DocumentSessionFilter.Contributing
        ),
        contributingSessionIds: [CREATOR],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Related only 0",
      })
    ).toBeDisabled();
  },
};

export const GroupsEmpty: Story = {
  name: "Groups: Empty",
  render: () => (
    <GroupedPanel
      data={{
        ...prd830SessionsResponse,
        detail: {
          ...prd830SessionsResponse.detail,
          sessions: [],
          mergedTrace: [],
        },
        trace: {
          ...prd830SessionsResponse.trace,
          items: [],
          sessions: [],
          qualifyingSessionCount: 0,
        },
        contributingSessionIds: [],
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("radiogroup", { name: "Sessions" })
    ).toBeNull();
  },
};

function CostPanel({
  costBreakdown = prd830CostBreakdown,
  data = prd830AttributedSessionsResponse,
}: Readonly<{
  costBreakdown?: SessionCostSummaryBreakdown;
  data?: DocumentSessionsResponse;
}>) {
  return <GroupedPanel costBreakdown={costBreakdown} data={data} />;
}

function costCard(canvasElement: HTMLElement) {
  return within(canvasElement).getByRole("button", {
    name: COST_CARD_NAME,
  });
}

export const CostAll: Story = {
  name: "Cost: All",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await expect(costCard(canvasElement)).toHaveTextContent("19 sessions");
  },
};

export const CostContributingOnly: Story = {
  name: "Cost: Contributing Only",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Contributing only 3",
      })
    );
    await expect(costCard(canvasElement)).toHaveTextContent("3 sessions");
  },
};

export const CostRelatedOnly: Story = {
  name: "Cost: Related Only",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Related only 16",
      })
    );
    await expect(costCard(canvasElement)).toHaveTextContent("16 sessions");
  },
};

export const CostBreakdownOpen: Story = {
  name: "Cost: Breakdown Open",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await userEvent.click(costCard(canvasElement));
    await expect(
      await within(canvasElement.ownerDocument.body).findByText("Unattributed")
    ).toBeVisible();
  },
};

export const CostBreakdownContributing: Story = {
  name: "Cost: Breakdown, Contributing Only",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(sessionToggle(canvasElement)).getByRole("radio", {
        name: "Contributing only 3",
      })
    );
    await userEvent.click(costCard(canvasElement));
    await expect(
      await within(canvasElement.ownerDocument.body).findByText("Unattributed")
    ).toBeVisible();
  },
};

export const CostSessionOpen: Story = {
  name: "Cost: Session Breakdown Open",
  render: () => <CostPanel />,
  play: async ({ canvasElement }) => {
    await userEvent.click(costCard(canvasElement));
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await body.findByRole("button", { name: SES_101424_NAME })
    );
    await expect(
      body.getByRole("button", { name: SES_101424_NAME })
    ).toHaveAttribute("aria-expanded", "true");
  },
};

export const CostPartial: Story = {
  name: "Cost: Partial Data",
  render: () => (
    <CostPanel
      costBreakdown={prd830PartialCostBreakdown}
      data={prd830PartialCostResponse}
    />
  ),
};

export const CostMeasuredZero: Story = {
  name: "Cost: Measured Zero",
  render: () => (
    <CostPanel
      costBreakdown={prd830ZeroCostBreakdown}
      data={prd830ZeroCostResponse}
    />
  ),
};

export const CostLongList: Story = {
  name: "Cost: Long List",
  render: () => <CostPanel costBreakdown={prd830LongListCostBreakdown} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(costCard(canvasElement));
    await expect(
      await within(canvasElement.ownerDocument.body).findByText("Unattributed")
    ).toBeVisible();
  },
};

export const CostWithoutShares: Story = {
  name: "Cost: Without Stored Shares",
  render: () => <GroupedPanel data={prd830AttributedSessionsResponse} />,
};

const COST_CARD_NAME = /Attributed session cost/;
const SES_101424_NAME = /SES-101424/;
