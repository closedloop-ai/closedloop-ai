import { ReadSource } from "@repo/api/src/types/read-source";
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  findSharedRouteHeading,
  findTopbarCurrentPage,
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

const READ_SOURCE_BADGE_TESTID = "read-source-badge";
const SESSION_DETAIL_HASH = "#/sessions/s-active";
const SESSION_NAME = "Shell Active Session";
const SESSION_DETAIL_MODULE_LOAD_TIMEOUT_MS = 120_000;

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

describe("ISS-5607 session-detail read source through the desktop shell", () => {
  setupAppShellSuite();

  beforeAll(async () => {
    await Promise.all([
      import("../components/sessions/SessionDetailView"),
      import("../components/sessions/session-read-source-topbar-action"),
    ]);
  }, SESSION_DETAIL_MODULE_LOAD_TIMEOUT_MS);

  it("mounts the badge in the Topbar of the session-detail route", async () => {
    installDesktopApi({ sessionDetailReadSource: true });

    renderDesktopApp(SESSION_DETAIL_HASH);

    const badge = await screen.findByTestId(READ_SOURCE_BADGE_TESTID);
    expect(badge.getAttribute("data-read-source")).toBe(ReadSource.Local);
    expect(badge.textContent).toBe("Local");
    const topbar = screen
      .getByRole("navigation", { name: "breadcrumb" })
      .closest("header");
    if (!topbar) {
      throw new Error("Topbar header not found");
    }
    expect(within(topbar).getByTestId(READ_SOURCE_BADGE_TESTID)).toBe(badge);
    expect(await findSharedRouteHeading(SESSION_NAME)).toBeDefined();
  });

  it("shows no badge on the detail route with the Labs flag off", async () => {
    installDesktopApi({ sessionDetailReadSource: false });

    renderDesktopApp(SESSION_DETAIL_HASH);

    expect(await findSharedRouteHeading(SESSION_NAME)).toBeDefined();
    expect(screen.queryByTestId(READ_SOURCE_BADGE_TESTID)).toBeNull();
  });

  it("shows no badge off the detail route, flag on", async () => {
    installDesktopApi({ sessionDetailReadSource: true });

    renderDesktopApp("#/sessions");

    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
    expect(screen.queryByTestId(READ_SOURCE_BADGE_TESTID)).toBeNull();
  });

  it("shows no badge over a detail route that resolved no session", async () => {
    installDesktopApi({ sessionDetailReadSource: true });

    renderDesktopApp("#/sessions/missing");

    expect(await screen.findByText("Session not found")).toBeDefined();
    expect(screen.queryByTestId(READ_SOURCE_BADGE_TESTID)).toBeNull();
  });
});
