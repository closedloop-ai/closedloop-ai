import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import LostWorkRoutePage from "../page";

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
  LostWorkPageClient: () => <div>Lost work QA target</div>,
}));

describe("lost-work page route", () => {
  it("renders the screen", () => {
    render(<LostWorkRoutePage />);

    expect(screen.getByText("Lost work QA target")).toBeInTheDocument();
  });

  it("wraps the screen in no route gate", () => {
    const { container } = render(<LostWorkRoutePage />);

    expect(container.querySelectorAll("[data-feature-flag]")).toHaveLength(0);
  });
});
