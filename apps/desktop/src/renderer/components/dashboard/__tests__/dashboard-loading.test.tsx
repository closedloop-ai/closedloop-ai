import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DashboardLoading } from "../dashboard-loading";

describe("DashboardLoading", () => {
  it("renders the skeleton grid so the route is never blank while reads resolve", () => {
    const { container } = render(<DashboardLoading />);

    const skeletonGrid = container.querySelector('[class~="xl:grid-cols-5"]');
    if (!skeletonGrid) {
      throw new Error("Dashboard loading skeleton grid was not rendered");
    }
    expect(skeletonGrid.classList.contains("grid-cols-1")).toBe(true);
    expect(skeletonGrid.classList.contains("lg:grid-cols-3")).toBe(true);
    expect(skeletonGrid.classList.contains("xl:grid-cols-5")).toBe(true);
    expect(skeletonGrid.classList.contains("grid-cols-2")).toBe(false);
  });

  it("renders no progress surface of its own", () => {
    render(<DashboardLoading />);

    expect(screen.queryAllByRole("progressbar")).toHaveLength(0);
    expect(screen.queryByText("Preparing dashboard…")).toBeNull();
  });
});
