import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderDesktopApp, setupAppShellSuite } from "./app-shell-harness";

vi.mock("@repo/app/shared/dev-tools/components/dev-tools-overlay", () => ({
  DevToolsOverlay: () => <div data-testid="dev-tools-overlay-marker" />,
}));
vi.mock("../components/UpdateBanner", () => ({ UpdateBanner: () => null }));
vi.mock("../components/desktop-session-expired-banner", () => ({
  DesktopSessionExpiredBanner: () => null,
}));
vi.mock("../components/desktop-sync-prompt", () => ({
  DesktopSyncPrompt: () => null,
}));
vi.mock("../components/command-palette/command-palette", () => ({
  CommandPalette: () => null,
}));
vi.mock("../components/layout/Sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar-marker" />,
}));
vi.mock("../components/layout/Topbar", () => ({
  Topbar: () => <div data-testid="topbar-marker" />,
}));
vi.mock("../components/layout/mac-window-controls-underlay", () => ({
  MacWindowControlsUnderlay: () => null,
}));
vi.mock("../components/dashboard/DashboardPage", () => ({
  DashboardPage: () => <div data-testid="dashboard-marker" />,
}));

describe("the desktop renderer mounts the Dev Tools overlay (ISS-12048)", () => {
  setupAppShellSuite();

  it("renders the overlay exactly once in the shell", async () => {
    renderDesktopApp("#/");

    await screen.findByTestId("sidebar-marker");
    expect(screen.getAllByTestId("dev-tools-overlay-marker")).toHaveLength(1);
  });
});
