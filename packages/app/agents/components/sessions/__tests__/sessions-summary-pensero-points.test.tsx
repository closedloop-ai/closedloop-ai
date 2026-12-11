import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const LOC_CARD_LABEL = "Merged LOC per $";
const POINTS_CARD_LABEL = "Pts / $";

describe("ISS-11117 Sessions listing Pts / $", () => {
  it("renders the points figure UNDER the points label", () => {
    renderRow(
      usageFixture({
        penseroPointsPerDollar: 12.34,
      })
    );

    const card = cardLabelled(POINTS_CARD_LABEL);
    expect(card.textContent).toContain("12.3");
    expect(card.textContent).toContain("across sessions in range");
    expect(screen.queryByText(LOC_CARD_LABEL)).toBeNull();
  });

  it("renders the LOC ratio with its LOC label when no numerator is sent", () => {
    renderRow(usageFixture());

    const card = cardLabelled(LOC_CARD_LABEL);
    expect(card.textContent).toContain("3.5");
    expect(screen.queryByText(POINTS_CARD_LABEL)).toBeNull();
  });

  it("publishes a MEASURED zero as 0 Pts / $, never as the LOC ratio", () => {
    renderRow(usageFixture({ penseroPointsPerDollar: 0 }));

    const card = cardLabelled(POINTS_CARD_LABEL);
    expect(card.textContent).toContain("0");
    expect(card.textContent).not.toContain("3.5");
  });
});

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalEstimatedCost: 42,
      apiEstimatedCost: 42,
      mergedPrCount: 7,
      mergedLocPerDollar: 3.5,
      ...overrides,
    }
  );
}

function renderRow(usage: AgentSessionUsageSummary) {
  return render(
    <SessionsSummaryCards authenticated isLoading={false} usage={usage} />
  );
}

function cardLabelled(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`card labelled ${label} is missing`);
  }
  return card;
}
