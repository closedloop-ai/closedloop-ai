import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DashboardFallback } from "../dashboard-fallback";

describe("DashboardFallback", () => {
  it("renders the dashboard header and skeleton so the lazy-load frame matches the in-page loading treatment (FEA-2933)", () => {
    const { container } = render(<DashboardFallback />);

    expect(
      screen.getByRole("heading", { level: 1, name: DASHBOARD_PAGE_TITLE })
    ).toBeDefined();
    expect(screen.getByText(DASHBOARD_PAGE_DESCRIPTION)).toBeDefined();
    expect(
      container.querySelectorAll('[data-slot="skeleton"]').length
    ).toBeGreaterThan(0);
    expect(screen.getByText("AI Impact")).toBeDefined();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
