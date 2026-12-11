import type { SummaryAggregate } from "@repo/api/src/utils/agent-component-summary-aggregate";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { KPI_NO_VALUE } from "@repo/app/shared/lib/format-utils";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgentsSummaryCards } from "../agents-summary-cards";

const COMPONENTS_LABEL = "Components";
const INVOCATIONS_LABEL = "Invocations";
const UNAVAILABLE_DETAIL = "Unavailable";
const LOADING_DETAIL = "Loading…";

describe("Agents summary cards with an absent LOC/$ ratio", () => {
  it("renders a null ratio as the LOC/$ card with the unavailable dash", () => {
    renderCards({ current: aggregate(null) });

    const card = locPerDollarCard();
    expect(card).toHaveTextContent(KPI_NO_VALUE);
    expect(card).toHaveTextContent("across 0 components");
    for (const label of [
      COMPONENTS_LABEL,
      INVOCATIONS_LABEL,
      AGENT_COMPONENT_AUTHORS_LABEL,
      LOC_PER_DOLLAR_LABEL,
    ]) {
      expect(
        screen.getByRole("button", { name: `About ${label}` })
      ).toBeInTheDocument();
    }
  });

  it("keeps a real zero distinct from the dash", () => {
    renderCards({ current: aggregate(0) });

    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.getByText("0.00")).toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).not.toBeInTheDocument();
  });

  it("keeps a non-finite ratio visible", () => {
    renderCards({ current: aggregate(Number.POSITIVE_INFINITY) });

    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.getByText(KPI_NO_VALUE)).toBeInTheDocument();
  });

  it("keeps a NaN ratio visible too", () => {
    renderCards({ current: aggregate(Number.NaN) });

    expect(screen.getByText(LOC_PER_DOLLAR_LABEL)).toBeInTheDocument();
    expect(screen.getByText(KPI_NO_VALUE)).toBeInTheDocument();
  });

  it("keeps every card of the failed-read strip", () => {
    renderCards({ current: emptyAggregate(), isError: true });

    expect(screen.getByText(COMPONENTS_LABEL)).toBeInTheDocument();
    expect(screen.getByText(INVOCATIONS_LABEL)).toBeInTheDocument();
    expect(screen.getByText(AGENT_COMPONENT_AUTHORS_LABEL)).toBeInTheDocument();
    expect(screen.getAllByText(UNAVAILABLE_DETAIL)).toHaveLength(3);
  });

  it("keeps every card of the loading strip", () => {
    renderCards({ current: emptyAggregate(), isLoading: true });

    expect(screen.getByText(COMPONENTS_LABEL)).toBeInTheDocument();
    expect(screen.getByText(INVOCATIONS_LABEL)).toBeInTheDocument();
    expect(screen.getByText(AGENT_COMPONENT_AUTHORS_LABEL)).toBeInTheDocument();
    expect(screen.getAllByText(LOADING_DETAIL)).toHaveLength(3);
  });
});

function renderCards({
  current,
  isError = false,
  isLoading = false,
}: {
  current: SummaryAggregate;
  isError?: boolean;
  isLoading?: boolean;
}) {
  return render(
    <AgentsSummaryCards
      current={current}
      isError={isError}
      isLoading={isLoading}
    />
  );
}

function locPerDollarCard() {
  return screen
    .getByRole("button", { name: `About ${LOC_PER_DOLLAR_LABEL}` })
    .closest("[data-slot='card']");
}

function aggregate(locPerDollar: number | null): SummaryAggregate {
  return {
    collaborators: 7,
    components: 42,
    hasVerifiableLocPerDollar: true,
    invocations: 310,
    invocationsExact: true,
    invocationsPluginCoverage: new Map(),
    locPerDollar,
    locPerDollarSampleSize: locPerDollar === null ? 0 : 23,
  };
}

function emptyAggregate(): SummaryAggregate {
  return {
    collaborators: 0,
    components: 0,
    hasVerifiableLocPerDollar: false,
    invocations: 0,
    invocationsExact: true,
    invocationsPluginCoverage: new Map(),
    locPerDollar: null,
    locPerDollarSampleSize: 0,
  };
}
