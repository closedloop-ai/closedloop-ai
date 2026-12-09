import {
  INSIGHTS_SCOPE_OPTIONS,
  InsightsPeriod,
  InsightsScope,
} from "@repo/api/src/types/insights";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  AnalyticsPageHeader,
  DEFAULT_SESSION_ANALYTICS_PERIOD,
  DEFAULT_SESSION_ANALYTICS_SCOPE,
  SESSION_ANALYTICS_SCOPES,
} from "../analytics-page-header";

function renderHeader(overrides: Record<string, unknown> = {}) {
  const onScopeChange = vi.fn();
  const onPeriodChange = vi.fn();
  render(
    <AnalyticsPageHeader
      onPeriodChange={onPeriodChange}
      onScopeChange={onScopeChange}
      period={DEFAULT_SESSION_ANALYTICS_PERIOD}
      scope={DEFAULT_SESSION_ANALYTICS_SCOPE}
      subtitle="Time spent on sessions that produced nothing"
      title="Lost work"
      {...overrides}
    />
  );
  return { onPeriodChange, onScopeChange };
}

describe("the shared analytics page header", () => {
  it("renders the title and subtitle it is given", () => {
    renderHeader();

    expect(
      screen.getByRole("heading", { name: "Lost work" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Time spent on sessions that produced nothing")
    ).toBeInTheDocument();
  });

  it("offers exactly the scopes these two reads can honor, in canonical order", () => {
    expect(SESSION_ANALYTICS_SCOPES).toEqual(
      INSIGHTS_SCOPE_OPTIONS.filter((scope) => scope !== InsightsScope.Team)
    );
    expect(SESSION_ANALYTICS_SCOPES[0]).toBe(InsightsScope.Me);
  });

  it("excludes Team, which neither route can honor", () => {
    expect(SESSION_ANALYTICS_SCOPES).not.toContain(InsightsScope.Team);
  });

  it("fails loudly if a scope is added upstream without a decision here", () => {
    expect(INSIGHTS_SCOPE_OPTIONS).toEqual([
      InsightsScope.Me,
      InsightsScope.Org,
      InsightsScope.Team,
    ]);
    expect(SESSION_ANALYTICS_SCOPES).toHaveLength(
      INSIGHTS_SCOPE_OPTIONS.length - 1
    );
  });

  it("defaults to the organization view over the 30-day window", () => {
    expect(DEFAULT_SESSION_ANALYTICS_SCOPE).toBe(InsightsScope.Org);
    expect(DEFAULT_SESSION_ANALYTICS_PERIOD).toBe(InsightsPeriod.Month);
  });

  it("gives both controls an accessible name", () => {
    renderHeader();

    expect(screen.getByRole("combobox", { name: "Scope" })).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Time period" })
    ).toBeInTheDocument();
  });
});
