import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { dashboardOnboardedStorageKey } from "../components/dashboard/dashboard-storage-keys";
import { DESKTOP_LABS_NAV_SECTION_STORAGE_KEY } from "../components/layout/sidebar-persistence";
import { pageTitleForNav } from "../navigation/nav-config";
import { NavId } from "../navigation/route-table";
import {
  DASHBOARD_NAV_LINK_RE,
  DESKTOP_SIDEBAR_OPEN_STORAGE_KEY,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

describe("App shell sidebar persistence", () => {
  setupAppShellSuite();

  it("persists desktop sidebar state across app shell remounts", async () => {
    const collapsedRender = renderDesktopApp("");

    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
    fireEvent.click(screen.getByTitle("Collapse sidebar"));
    expect(await screen.findByTitle("Expand sidebar")).toBeDefined();
    expect(window.localStorage.getItem(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY)).toBe(
      "false"
    );
    collapsedRender.unmount();

    const expandedRender = renderDesktopApp("");
    expect(await screen.findByTitle("Expand sidebar")).toBeDefined();
    fireEvent.click(screen.getByTitle("Expand sidebar"));
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
    expect(window.localStorage.getItem(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY)).toBe(
      "true"
    );
    expandedRender.unmount();

    renderDesktopApp("");
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
  });

  it("persists the desktop Labs nav section after app shell remounts", async () => {
    const firstRender = renderDesktopApp("");
    const labsToggle = await screen.findByRole("button", { name: "Labs" });

    expect(labsToggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      screen.queryByRole("link", { name: pageTitleForNav(NavId.Insights) })
    ).toBeNull();

    fireEvent.click(labsToggle);

    expect(labsToggle.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByRole("link", { name: "Insights" })).toBeDefined();
    expect(
      window.localStorage.getItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY)
    ).toBe("true");
    firstRender.unmount();

    renderDesktopApp("");

    const restoredLabsToggle = await screen.findByRole("button", {
      name: "Labs",
    });
    expect(restoredLabsToggle.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByRole("link", { name: "Insights" })).toBeDefined();
  });

  it("hydrates the desktop Labs nav section from storage on initial app shell load", async () => {
    window.localStorage.setItem(DESKTOP_LABS_NAV_SECTION_STORAGE_KEY, "true");

    renderDesktopApp("");

    const labsToggle = await screen.findByRole("button", { name: "Labs" });
    expect(labsToggle.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByRole("link", { name: "Insights" })).toBeDefined();
  });

  it("defaults desktop sidebar expanded for missing or corrupt persisted values", async () => {
    window.localStorage.setItem(
      `${DESKTOP_SIDEBAR_OPEN_STORAGE_KEY}.similar`,
      "false"
    );
    const wrongKeyRender = renderDesktopApp("");
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
    wrongKeyRender.unmount();

    window.localStorage.clear();
    window.localStorage.setItem(dashboardOnboardedStorageKey, "1");
    window.localStorage.setItem(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY, "collapsed");
    renderDesktopApp("");
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
  });

  it("defaults desktop sidebar expanded when localStorage read is unavailable", async () => {
    const realStorage = window.localStorage;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        ...realStorage,
        getItem: (key: string) => {
          if (key === DESKTOP_SIDEBAR_OPEN_STORAGE_KEY) {
            throw new Error("localStorage read blocked");
          }
          return realStorage.getItem(key);
        },
        setItem: (key: string, value: string) =>
          realStorage.setItem(key, value),
      },
    });
    const fallbackRender = renderDesktopApp("");
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();
    fallbackRender.unmount();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: realStorage,
    });

    window.localStorage.setItem(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY, "false");
    renderDesktopApp("");
    expect(await screen.findByTitle("Expand sidebar")).toBeDefined();
  });

  it("renders the dashboard nav link with no loading throbber", async () => {
    renderDesktopApp("");

    const dashboardLink = await screen.findByRole("link", {
      name: DASHBOARD_NAV_LINK_RE,
    });
    expect(dashboardLink.getAttribute("href")).toBe("#/dashboard");
    expect(screen.queryByLabelText("Preparing dashboard")).toBeNull();
  });

  it("keeps desktop sidebar responsive when localStorage write fails", async () => {
    window.localStorage.setItem(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY, "true");
    renderDesktopApp("");
    expect(await screen.findByTitle("Collapse sidebar")).toBeDefined();

    const setItemSpy = vi
      .spyOn(window.localStorage, "setItem")
      .mockImplementation(() => {
        throw new Error("localStorage write blocked");
      });

    fireEvent.click(screen.getByTitle("Collapse sidebar"));

    expect(await screen.findByTitle("Expand sidebar")).toBeDefined();
    expect(setItemSpy).toHaveBeenCalledWith(
      DESKTOP_SIDEBAR_OPEN_STORAGE_KEY,
      "false"
    );
    expect(window.desktopApi.db.getSubAgents).not.toHaveBeenCalled();
    expect(window.desktopApi.db.getTools).not.toHaveBeenCalled();
    expect(window.desktopApi.db.getWorkflowData).not.toHaveBeenCalled();
    setItemSpy.mockRestore();
  });
});
