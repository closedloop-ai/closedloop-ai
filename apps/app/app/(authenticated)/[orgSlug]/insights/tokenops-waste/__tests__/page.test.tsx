import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import TokenOpsWasteRoutePage from "../page";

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
  TokenOpsWastePageClient: () => <div>TokenOps waste QA target</div>,
}));

describe("tokenops-waste page route", () => {
  it("renders the screen", () => {
    render(<TokenOpsWasteRoutePage />);

    expect(screen.getByText("TokenOps waste QA target")).toBeInTheDocument();
  });

  it("wraps the screen in no route gate", () => {
    const { container } = render(<TokenOpsWasteRoutePage />);

    expect(container.querySelectorAll("[data-feature-flag]")).toHaveLength(0);
  });
});
