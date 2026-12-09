import { TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import TokenCapitalizationRoutePage from "../page";

vi.mock("@/components/feature-flag-route-gate", () => ({
  FeatureFlagRouteGate: ({
    children,
    flag,
  }: {
    children: ReactNode;
    flag: string;
  }) => <div data-feature-flag={flag}>{children}</div>,
}));

vi.mock("../page-client", () => ({
  TokenCapitalizationPageClient: () => (
    <div>Token capitalization QA target</div>
  ),
}));

describe("token-capitalization page route", () => {
  it("renders the screen inside the report's own route gate", () => {
    render(<TokenCapitalizationRoutePage />);

    expect(
      screen
        .getByText("Token capitalization QA target")
        .closest("[data-feature-flag]")
    ).toHaveAttribute(
      "data-feature-flag",
      TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY
    );
  });
});
