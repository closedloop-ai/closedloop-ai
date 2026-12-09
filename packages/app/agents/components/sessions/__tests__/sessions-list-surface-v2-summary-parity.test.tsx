import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentSessionUsageSummaryFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ALL_UNKNOWN_COST_USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  {
    totalEstimatedCost: 0,
    apiEstimatedCost: 0,
    subscriptionEstimatedCost: 70,
  }
);

const ROWS = [createSessionTableRowFixture()];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SessionsListSurfaceV2 summary-row parity (ISS-7355)", () => {
  it("forwards costUnknownActive, so an all-unknown cohort is never summed to a fabricated $0", () => {
    stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2
        isLoading={false}
        rows={ROWS}
        summaryCards={{ costUnknownActive: true }}
        usage={ALL_UNKNOWN_COST_USAGE}
      />
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText("$0")).toBeNull();
    expect(screen.queryByText("$0.00")).toBeNull();
  });

  it("still renders metered spend when costUnknownActive is not set", () => {
    stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2
        isLoading={false}
        rows={ROWS}
        usage={createAgentSessionUsageSummaryFixture(
          AgentSessionViewerScope.Organization,
          {
            totalEstimatedCost: 30,
            apiEstimatedCost: 30,
            subscriptionEstimatedCost: 0,
          }
        )}
      />
    );

    expect(screen.getByText("$30")).toBeInTheDocument();
  });

  it("forwards the summary read's own isError independently of the row read", () => {
    stubContainerWidthPx(1440);
    render(
      <SessionsListSurfaceV2
        isError={false}
        isLoading={false}
        rows={ROWS}
        summaryCards={{ isError: true }}
        usage={createAgentSessionUsageSummaryFixture(
          AgentSessionViewerScope.Organization,
          {
            totalEstimatedCost: 30,
            apiEstimatedCost: 30,
            subscriptionEstimatedCost: 0,
          }
        )}
      />
    );

    expect(screen.queryByText("$30")).toBeNull();
  });
});
