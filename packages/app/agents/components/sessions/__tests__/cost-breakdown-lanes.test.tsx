import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  buildCostBreakdownLanes,
  COST_BREAKDOWN_DISCLOSURE_LABEL,
} from "../cost-breakdown-lanes";
import { SESSIONS_COST_BREAKDOWN_DISCLOSURE_LABEL } from "../cost-metric-card";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";

function usage(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalEstimatedCost: 150,
      subscriptionEstimatedCost: 50,
      apiEstimatedCost: 100,
      meteredEstimatedCost: 40,
      unknownEstimatedCost: 60,
      ...overrides,
    }
  );
}

async function openLanes(
  overrides: Partial<AgentSessionUsageSummary> = {}
): Promise<void> {
  const user = userEvent.setup();
  render(buildCostBreakdownLanes(usage(overrides)));
  await user.click(
    screen.getByRole("button", { name: COST_BREAKDOWN_DISCLOSURE_LABEL })
  );
}

const LANE_LABELS = [
  "API-billed",
  "Subscription-covered",
  "Billing unknown",
] as const;

const SHARE_DECORATION = /[<>%]/g;

function renderedValues(): (string | undefined)[] {
  return LANE_LABELS.map(
    (label) =>
      screen.getByText(label).nextElementSibling?.nextElementSibling
        ?.textContent
  );
}

function renderedShares(): number[] {
  return LANE_LABELS.map((label) => {
    const text = screen.getByText(label).nextElementSibling?.textContent ?? "";
    return Number.parseFloat(text.replace(SHARE_DECORATION, ""));
  });
}

describe("buildCostBreakdownLanes", () => {
  it("states each lane's figure and share against the total", async () => {
    await openLanes();

    const api = screen.getByText("API-billed");
    expect(api.nextElementSibling?.textContent).toBe("26.7%");
    expect(api.nextElementSibling?.nextElementSibling?.textContent).toBe("$40");
  });

  it("never lets the lane shares exceed 100% in total", async () => {
    await openLanes({
      totalEstimatedCost: 1,
      meteredEstimatedCost: 0.4,
      subscriptionEstimatedCost: 0.4,
      apiEstimatedCost: 0.6,
      unknownEstimatedCost: 0.2,
    });

    const total = renderedShares().reduce((sum, share) => sum + share, 0);
    expect(total).toBeLessThanOrEqual(100);
  });

  it("does not rewrite a sub-dollar lane to make the column reconcile", async () => {
    await openLanes({
      totalEstimatedCost: 1,
      meteredEstimatedCost: 0.4,
      subscriptionEstimatedCost: 0.4,
      apiEstimatedCost: 0.6,
      unknownEstimatedCost: 0.2,
    });

    const api = screen.getByText("API-billed");
    expect(api.nextElementSibling?.nextElementSibling?.textContent).toBe(
      "$0.40"
    );
  });

  it("does not rewrite a whole-dollar lane down below a dollar", async () => {
    await openLanes({
      totalEstimatedCost: 2.4,
      meteredEstimatedCost: 1.4,
      subscriptionEstimatedCost: 0.5,
      apiEstimatedCost: 1.9,
      unknownEstimatedCost: 0.5,
    });

    const api = screen.getByText("API-billed");
    const value = api.nextElementSibling?.nextElementSibling?.textContent;
    expect(value).not.toBe("$0.40");
    expect(value).toBe("$1");
    expect(api.nextElementSibling?.textContent).toBe("58.3%");
  });

  it("absorbs whole-dollar rounding into the largest lane so the column sums", async () => {
    await openLanes({
      totalEstimatedCost: 48_920.5,
      meteredEstimatedCost: 16_825.4,
      subscriptionEstimatedCost: 31_004.18,
      apiEstimatedCost: 17_916.32,
      unknownEstimatedCost: 1090.92,
    });

    expect(
      screen.getByText("Subscription-covered").nextElementSibling
        ?.nextElementSibling?.textContent
    ).toBe("$31,005");
  });

  it("grades each share on the payload's figure, not the allocated one", async () => {
    await openLanes({
      totalEstimatedCost: 100,
      meteredEstimatedCost: 50.4,
      subscriptionEstimatedCost: 30.3,
      apiEstimatedCost: 69.7,
      unknownEstimatedCost: 19.3,
    });

    const api = screen.getByText("API-billed");
    expect(api.nextElementSibling?.nextElementSibling?.textContent).toBe("$51");
    expect(api.nextElementSibling?.textContent).toBe("50.4%");
  });

  it("never renders a negative lane figure when the remainder is -1", async () => {
    await openLanes({
      totalEstimatedCost: 1.5,
      meteredEstimatedCost: 0.5,
      subscriptionEstimatedCost: 0.5,
      apiEstimatedCost: 1,
      unknownEstimatedCost: 0.5,
    });

    expect(renderedValues()).toEqual(["$1", "$1", "$1"]);
  });

  it("clamps a near-zero share to <0.1% instead of rounding to 0.0%", async () => {
    await openLanes({
      totalEstimatedCost: 10_000,
      meteredEstimatedCost: 4,
      subscriptionEstimatedCost: 6000,
      apiEstimatedCost: 4000,
      unknownEstimatedCost: 3996,
    });

    const api = screen.getByText("API-billed");
    expect(api.nextElementSibling?.textContent).toBe("<0.1%");
  });

  it("clamps a near-total share to >99.9% instead of rounding to 100.0%", async () => {
    await openLanes({
      totalEstimatedCost: 10_000,
      meteredEstimatedCost: 9995,
      subscriptionEstimatedCost: 3,
      apiEstimatedCost: 9997,
      unknownEstimatedCost: 2,
    });

    const api = screen.getByText("API-billed");
    expect(api.nextElementSibling?.textContent).toBe(">99.9%");
  });

  it("gives every lane label the same weight, including Billing unknown", async () => {
    await openLanes();

    const tone = (label: string) =>
      screen.getAllByText(label)[0]?.className ?? "";
    expect(tone("Billing unknown")).toContain("text-foreground");
    expect(tone("Billing unknown")).not.toContain("text-muted-foreground");
    expect(tone("Billing unknown")).toBe(tone("API-billed"));
  });

  it("renders nothing when the payload cannot be split", () => {
    const { container } = render(
      buildCostBreakdownLanes(usage({ meteredEstimatedCost: undefined }))
    );

    expect(container.querySelector("dl")).toBeNull();
  });
});

describe("the Cost breakdown disclosure (ISS-8157)", () => {
  it("names the disclosure trigger in product's sentence case", async () => {
    await openLanes();

    const trigger = screen.getByRole("button", {
      name: COST_BREAKDOWN_DISCLOSURE_LABEL,
    });
    expect(trigger).toBeTruthy();
    expect(COST_BREAKDOWN_DISCLOSURE_LABEL).toBe("Cost breakdown");
  });

  it("gives the trigger a real hit target, not a bare glyph line", async () => {
    await openLanes();

    const trigger = screen.getByRole("button", {
      name: COST_BREAKDOWN_DISCLOSURE_LABEL,
    });
    expect(trigger.className).toContain("h-6");
  });

  it("names the popover for a screen reader, not just visually", async () => {
    await openLanes();

    expect(
      screen.getByRole("dialog", {
        name: SESSIONS_COST_BREAKDOWN_DISCLOSURE_LABEL,
      })
    ).toBeTruthy();
  });

  it("reveals the three lanes only once the disclosure is opened", async () => {
    const user = userEvent.setup();
    render(buildCostBreakdownLanes(usage()));

    expect(screen.queryAllByText("API-billed")).toHaveLength(0);

    await user.click(
      screen.getByRole("button", { name: COST_BREAKDOWN_DISCLOSURE_LABEL })
    );

    for (const label of [
      "API-billed",
      "Subscription-covered",
      "Billing unknown",
    ]) {
      expect(screen.getAllByText(label)).toHaveLength(1);
    }
  });
});
