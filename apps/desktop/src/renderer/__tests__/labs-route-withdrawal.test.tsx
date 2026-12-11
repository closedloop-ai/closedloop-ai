import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../shared/desktop-docs-help-flag";
import {
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));
vi.mock("../components/help/help-view", () => ({
  HelpView: () => <div data-testid="route-body:help" />,
}));

setupAppShellSuite();

const BLANK_WHEN_CLOSED = [
  {
    hash: "#/help",
    key: DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY,
    bodyTestId: "route-body:help",
    turnedOff: "Help is turned off",
  },
] as const;

const VIEW_ONLINE_NAME = /View online/i;

describe("ISS-9731 Labs route withdrawal", () => {
  for (const surface of BLANK_WHEN_CLOSED) {
    it(`mounts ${surface.hash} normally once its gate is open`, async () => {
      installDesktopApi({
        labsNav: true,
        assignmentFlags: {
          [surface.key]: true,
        },
      });

      renderDesktopApp(surface.hash);

      expect(await screen.findByTestId(surface.bodyTestId)).toBeTruthy();
      expect(screen.queryByText(surface.turnedOff)).toBeNull();
    });

    it(`leaves ${surface.hash} blank when its gate is closed`, async () => {
      installDesktopApi({
        labsNav: true,
        assignmentFlags: {
          [surface.key]: false,
        },
      });

      renderDesktopApp(surface.hash);

      await waitFor(() => {
        expect(screen.queryByRole("status")).toBeNull();
      });
      expect(screen.queryByTestId(surface.bodyTestId)).toBeNull();
      expect(screen.queryByText(surface.turnedOff)).toBeNull();
    });
  }

  it("withdraws Agents to the panel when its gate is closed (ISS-5310)", async () => {
    installDesktopApi({
      labsNav: true,
      agentsNav: false,
    });

    renderDesktopApp("#/agents");

    expect(await screen.findByText("Agents is turned off")).toBeTruthy();
    expect(screen.queryByRole("link", { name: VIEW_ONLINE_NAME })).toBeNull();
  });
});
