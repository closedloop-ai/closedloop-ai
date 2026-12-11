import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import InsightsRoutePage from "../page";

vi.mock("@/components/feature-flag-route-gate", () => ({
  FeatureFlagRouteGate: ({
    children,
    flag,
  }: {
    children: ReactNode;
    flag: string;
  }) => <div data-feature-flag={flag}>{children}</div>,
}));

vi.mock("@repo/app/insights/components/insights-data-source-provider", () => ({
  WebInsightsDataSourceProvider: ({
    children,
    githubAuthorizeHref,
    teamScopes,
  }: {
    children: ReactNode;
    githubAuthorizeHref?: string;
    teamScopes?: boolean;
  }) => (
    <div
      data-github-authorize-href={githubAuthorizeHref}
      data-team-scopes={String(teamScopes)}
      data-testid="web-insights-data-source"
    >
      {children}
    </div>
  ),
}));

vi.mock("@repo/app/insights/components/insights-page", () => ({
  InsightsPage: ({ storageNamespace }: { storageNamespace?: string }) => (
    <main>
      <h1>Insights QA target</h1>
      <p>Storage namespace: {storageNamespace}</p>
    </main>
  ),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

describe("org insights page route", () => {
  it("renders the shared Insights surface when the feature gate permits it", () => {
    render(<InsightsRoutePage />);

    expect(screen.getByText("Insights QA target")).toBeInTheDocument();
    expect(screen.getByTestId("web-insights-data-source")).toHaveAttribute(
      "data-github-authorize-href",
      "/connect/github/link?returnTo=%2Facme%2Finsights"
    );
    expect(screen.getByTestId("web-insights-data-source")).not.toHaveAttribute(
      "data-github-install-href"
    );
    expect(screen.getByText("Storage namespace: acme")).toBeInTheDocument();
    expect(
      screen.getByText("Insights QA target").closest("[data-feature-flag]")
    ).toHaveAttribute("data-feature-flag", INSIGHTS_FEATURE_FLAG_KEY);
  });

  it("asks the provider for team scopes, because it renders the scope selector", () => {
    render(<InsightsRoutePage />);

    expect(screen.getByTestId("web-insights-data-source")).toHaveAttribute(
      "data-team-scopes",
      "true"
    );
  });
});
