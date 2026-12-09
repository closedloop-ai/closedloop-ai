import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardOnboardedStorageKey } from "../components/dashboard/dashboard-storage-keys";
import { renderDesktopApp, setupAppShellSuite } from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

const WELCOME_HEADING = "Discover how you (and your team) build with AI.";

describe("App shell on a true first run", () => {
  setupAppShellSuite();

  beforeEach(() => {
    window.localStorage.removeItem(dashboardOnboardedStorageKey);
  });

  it("mounts the shell with the guided welcome dialog open over it", async () => {
    renderDesktopApp("");

    expect(
      await screen.findByRole("dialog", { name: WELCOME_HEADING })
    ).toBeDefined();
    expect(document.querySelector("main")).not.toBeNull();
  });
});
