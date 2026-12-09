import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderDesktopApp, setupAppShellSuite } from "./app-shell-harness";

vi.mock("../components/branches/branch-detail-view", () => ({
  BranchDetailView: ({
    branchId,
    backHref,
  }: {
    branchId: string;
    backHref: string;
  }) => (
    <div data-back-href={backHref} data-testid="branch-detail">
      {branchId}
    </div>
  ),
}));

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

describe("Desktop branch-detail Back navigation (FEA-4262)", () => {
  setupAppShellSuite();

  it("points branch-detail Back at the sessions list when arriving via ?from=session", async () => {
    renderDesktopApp("#/branches/b-1?from=session");

    const detail = await screen.findByTestId("branch-detail");
    expect(detail.getAttribute("data-back-href")).toBe("/sessions");
  });

  it("keeps branch-detail Back on the Branches list when the referrer is absent or unknown", async () => {
    renderDesktopApp("#/branches/b-1?from=bogus");

    const detail = await screen.findByTestId("branch-detail");
    expect(detail.getAttribute("data-back-href")).toBe("/branches");
  });
});
