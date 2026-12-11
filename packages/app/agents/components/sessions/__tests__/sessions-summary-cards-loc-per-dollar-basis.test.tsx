import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import {
  SessionsSummaryCardId,
  sessionsSummaryCardOptions,
} from "../sessions-summary-card-visibility";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const TOTAL_COST_SENTENCE =
  "Merged gross lines divided by the total estimated cost across matched sessions.";

const UNRECOGNIZED_SENTENCE =
  "This figure was computed on a basis this version of the app does not recognize.";

const LINES_PER_DOLLAR_WHAT =
  "Lines of code merged per dollar, output efficiency. Higher is better.";

const UNRECOGNIZED_WHAT =
  "Numerator and denominator are not stated by this response.";

const NEWER_SERVER_PAYLOAD: Pick<
  AgentSessionUsageSummary,
  "mergedLocPerDollarBasis"
> = JSON.parse('{"mergedLocPerDollarBasis":"pensero_points_over_total_cost"}');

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

const UNRECOGNIZED_LABEL = "Efficiency ratio";

const SHIPPED_DETAIL = "across sessions in range";
const UNRECOGNIZED_DETAIL = "scope not stated";

function readInfoHintText(
  usage: AgentSessionUsageSummary,
  label: string = LOC_PER_DOLLAR_LABEL
): string {
  render(
    <SessionsSummaryCards authenticated isLoading={false} usage={usage} />
  );
  const trigger = screen.getByRole("button", { name: `About ${label}` });
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
  const hint = screen.getByRole("dialog", { name: `About ${label}` });
  return hint.textContent ?? "";
}

describe("ISS-9848 — the LOC/$ card renders the basis the payload states", () => {
  it("states the total-cost basis when the server names it", () => {
    const hint = readInfoHintText(
      usageFixture({ mergedLocPerDollarBasis: "merged_lines_over_total_cost" })
    );

    expect(hint).toContain(TOTAL_COST_SENTENCE);
  });

  it("keeps the pre-ISS-9848 sentence when the server states no basis", () => {
    const hint = readInfoHintText(usageFixture());

    expect(hint).toContain(TOTAL_COST_SENTENCE);
    expect(hint).not.toContain(UNRECOGNIZED_SENTENCE);
  });

  it("declines to describe a basis from a newer server rather than guessing", () => {
    const hint = readInfoHintText(
      usageFixture(NEWER_SERVER_PAYLOAD),
      UNRECOGNIZED_LABEL
    );

    expect(hint).toContain(UNRECOGNIZED_SENTENCE);
    expect(hint).not.toContain(TOTAL_COST_SENTENCE);
  });

  it("still renders the ratio itself under an unrecognized basis", () => {
    render(
      <SessionsSummaryCards
        authenticated
        isLoading={false}
        usage={usageFixture(NEWER_SERVER_PAYLOAD)}
      />
    );

    expect(screen.getByText("3.50")).toBeInTheDocument();
  });

  it("stops calling the figure LOC/$ when the basis is one it cannot name", () => {
    const hint = readInfoHintText(
      usageFixture(NEWER_SERVER_PAYLOAD),
      UNRECOGNIZED_LABEL
    );

    expect(hint).toContain(UNRECOGNIZED_WHAT);
    expect(hint).not.toContain(LINES_PER_DOLLAR_WHAT);
  });

  it("keeps the lines-per-dollar sentence for a stated and an absent basis", () => {
    expect(
      readInfoHintText(
        usageFixture({
          mergedLocPerDollarBasis: "merged_lines_over_total_cost",
        })
      )
    ).toContain(LINES_PER_DOLLAR_WHAT);
    cleanup();
    expect(readInfoHintText(usageFixture())).toContain(LINES_PER_DOLLAR_WHAT);
  });

  it("tells two responses carrying the SAME ratio and DIFFERENT bases apart", () => {
    const stated = readInfoHintText(
      usageFixture({ mergedLocPerDollarBasis: "merged_lines_over_total_cost" })
    );
    cleanup();
    const newer = readInfoHintText(
      usageFixture(NEWER_SERVER_PAYLOAD),
      UNRECOGNIZED_LABEL
    );

    expect(stated).not.toBe(newer);
  });
});

describe("ISS-9978 — the label and caption state only what the basis claims", () => {
  it("stops naming the unit and numerator in the label under an unrecognized basis", () => {
    render(
      <SessionsSummaryCards
        authenticated
        isLoading={false}
        usage={usageFixture(NEWER_SERVER_PAYLOAD)}
      />
    );

    expect(screen.getByText(UNRECOGNIZED_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(LOC_PER_DOLLAR_LABEL)).not.toBeInTheDocument();
  });

  it("stops claiming the population in the caption under an unrecognized basis", () => {
    render(
      <SessionsSummaryCards
        authenticated
        isLoading={false}
        usage={usageFixture(NEWER_SERVER_PAYLOAD)}
      />
    );

    expect(screen.getByText(UNRECOGNIZED_DETAIL)).toBeInTheDocument();
    expect(screen.queryByText(SHIPPED_DETAIL)).not.toBeInTheDocument();
  });

  it("still renders the ratio itself once the label and caption coarsen", () => {
    render(
      <SessionsSummaryCards
        authenticated
        isLoading={false}
        usage={usageFixture(NEWER_SERVER_PAYLOAD)}
      />
    );

    expect(screen.getByText("3.50")).toBeInTheDocument();
  });

  it.each([
    [
      "a stated basis",
      { mergedLocPerDollarBasis: "merged_lines_over_total_cost" },
    ],
    ["no basis at all", {}],
  ])(
    "keeps the shipped label and caption for %s",
    (_case, overrides: Partial<AgentSessionUsageSummary>) => {
      render(
        <SessionsSummaryCards
          authenticated
          isLoading={false}
          usage={usageFixture(overrides)}
        />
      );

      expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
      expect(screen.getByText(SHIPPED_DETAIL)).toBeInTheDocument();
      expect(screen.queryByText(UNRECOGNIZED_LABEL)).not.toBeInTheDocument();
      expect(screen.queryByText(UNRECOGNIZED_DETAIL)).not.toBeInTheDocument();
    }
  );

  it("leaves the options-menu row naming the card statically", () => {
    const locPerDollarOption = sessionsSummaryCardOptions().find(
      (option) => option.key === SessionsSummaryCardId.LocPerDollar
    );

    expect(locPerDollarOption?.label).toBe("LOC / $");
  });
});
